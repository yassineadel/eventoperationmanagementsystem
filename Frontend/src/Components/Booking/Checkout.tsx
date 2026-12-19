import { PolicyLinks } from '../../Policies'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { usePreferences } from '../Auth/preferences'
import { useSession } from '../Auth/sessionContext'
import type { Event } from '../Homepage/types'
import Icon from '../Homepage/components/Icon'
import { useBooking } from './bookingContext'
import { selectionTotals, validAttendee, type SampleReceipt } from './bookingModel'
import { selectionPath, getBookingEvent, isLiveEvent } from './catalogue'
import { createServerOrder, payOnServer, SeatMismatchError, waitForOrder } from './liveCheckout'
import StripeCardForm, { type StripeCardFormHandle } from './StripePayment'
import { getPaymentConfig, type Order, type PaymentConfig } from '../../lib/bookingApi'
import { bookingMoney, bookingNumber } from './strings'
import { useBookingStrings } from './liveStrings'
import { BookingEmpty, BookingShell, OrderSummary, TicketDescription } from './BookingParts'
import PolicyDialog from './PolicyDialog'
import LiveBookingRestore from './LiveBookingRestore'
import { resolveAttendeeNames } from './attendees'
import { useTickets } from '../Tickets/ticketsContext'
import PaymentMethods from './PaymentMethods'
import { paymentMethodName, type PaymentMethodId } from './paymentOptions'

function CheckoutResult({ event, receipt, outcome }: { event: Event; receipt?: SampleReceipt; outcome?: 'declined' | 'timeout' }) {
  const { lang } = usePreferences()
  const t = useBookingStrings(event.id)
  const { act } = useBooking()
  return <BookingShell step={3} event={event} title={receipt ? t.successTitle : outcome === 'declined' ? t.declinedTitle : t.timeoutTitle} lead={receipt ? t.successLead : outcome === 'declined' ? t.declinedLead : t.timeoutLead}>
    <section className={`booking-result booking-panel${receipt ? ' is-success' : ''}`} aria-live="polite"><span className="booking-result-mark"><Icon name={receipt ? 'ticket' : 'clock'} size={42} /></span><h2>{event.title[lang]}</h2>
      {receipt && <><p className="discovery-eyebrow">{t.sampleReference}</p><strong className="booking-reference" dir="ltr">{receipt.reference}</strong><dl className="booking-result-facts"><div><dt>{t.receiptQuantity}</dt><dd>{bookingNumber(receipt.quantity, lang)}</dd></div><div><dt>{t.receiptTotal}</dt><dd>{bookingMoney(receipt.total, lang)}</dd></div></dl></>}
      <p className="booking-subtle-note">{t.paymentNote}</p><div className="booking-actions"><Link className="home-outline-button" to="/events">{t.browse}</Link><Link className="home-button" to={selectionPath(event.id)} onClick={() => act({ type: 'reset', eventId: event.id })}>{t.chooseAgain}<Icon name="arrow" size={18} /></Link></div>
    </section>
  </BookingShell>
}

// After a page refresh, a real event's cart is loaded again from the server first
export default function Checkout() {
  return <LiveBookingRestore><CheckoutContent /></LiveBookingRestore>
}

function CheckoutContent() {
  const { lang } = usePreferences()
  const t = useBookingStrings()
  const { state, names: enteredNames, act, now } = useBooking()
  const { state: wallet } = useTickets()
  const navigate = useNavigate()
  const session = useSession()
  const names = resolveAttendeeNames(state.items, enteredNames, session.status === 'authenticated' ? session.user : null)
  const [choice, setChoice] = useState<'success' | 'declined' | 'timeout'>('success')
  const [method, setMethod] = useState<PaymentMethodId | null>(null)
  const [methodError, setMethodError] = useState(false)
  const [outcome, setOutcome] = useState<'declined' | 'timeout' | null>(null)
  const [policyOpen, setPolicyOpen] = useState(false)
  const [reviewed, setReviewed] = useState(false)
  const [accepted, setAccepted] = useState(false)
  const [policyError, setPolicyError] = useState(false)
  const [processing, setProcessing] = useState(false)
  const inFlight = useRef(false)
  // Made once per visit to this page: retrying the same checkout never creates a second order
  const [idempotencyKey] = useState(() => crypto.randomUUID())
  const [serverError, setServerError] = useState('')
  const event = state.eventId && (!import.meta.env.PROD || isLiveEvent(state.eventId)) ? getBookingEvent(state.eventId) : undefined
  const { total } = selectionTotals(state.eventId, state.items)
  const isFree = total === 0
  // Real events pay with whatever the server uses: Stripe shows its card form after the order is created
  const [payConfig, setPayConfig] = useState<PaymentConfig | null>(null)
  const card = useRef<StripeCardFormHandle>(null)
  const live = state.eventId ? isLiveEvent(state.eventId) : false
  useEffect(() => {
    if (!live || isFree) return
    const controller = new AbortController()
    getPaymentConfig(controller.signal).then(setPayConfig).catch(() => {})
    return () => controller.abort()
  }, [live, isFree])
  const stripeMode = live && !isFree && payConfig?.provider === 'stripe' && !!payConfig.publishableKey
  const finishLiveOrder = useCallback((order: Order) => {
    if (order.status === 'PAID' || order.status === 'PENDING') navigate(`/orders/${encodeURIComponent(order.id)}/confirmation`, { replace: true })
    else setOutcome(order.status === 'FAILED' ? 'declined' : 'timeout')
    act({ type: 'release' })
  }, [navigate, act])

  const submit = useCallback(async (submission: FormEvent) => {
    submission.preventDefault()
    const { eventId } = state
    if (inFlight.current || !eventId || !live) return
    if (!isFree && !stripeMode && !method) { setMethodError(true); document.getElementById('booking-payment-methods')?.focus(); return }
    if (!accepted || !reviewed) { setPolicyError(true); document.getElementById('booking-read-policies')?.focus(); return }
    if (!state.items.length || !state.expiresAt || state.expiresAt <= Date.now()) { act({ type: 'expire' }); return }
    if (state.items.some((item) => !validAttendee(names[item.key] ?? ''))) return
    inFlight.current = true
    setProcessing(true)
    setServerError('')
    try {
      if (!stripeMode) {
        const order = await payOnServer(eventId, state.items, names, idempotencyKey, isFree ? 'success' : choice)
        finishLiveOrder(order)
        return
      }

      const form = card.current
      if (!form) { setServerError(t.loadError); return }
      const cardError = await form.check()
      if (cardError !== null) { setServerError(cardError); return }
      const { order, payment } = await createServerOrder(eventId, state.items, names, idempotencyKey)
      if (order.status !== 'PENDING') { finishLiveOrder(order); return }
      if (!payment?.clientSecret) { setServerError(t.loadError); return }
      // Retrying a declined card reuses the existing order.
      const payError = await form.pay(payment.clientSecret, order.id)
      if (payError) { setServerError(payError); return }
      finishLiveOrder(await waitForOrder(order.id, 20))
    } catch (error) {
      setServerError(error instanceof SeatMismatchError ? t.seatMismatch : error instanceof Error ? error.message : t.loadError)
    } finally {
      inFlight.current = false
      setProcessing(false)
    }
  }, [accepted, reviewed, state, names, act, choice, method, isFree, t, live, stripeMode, finishLiveOrder, idempotencyKey])

  if (state.receipt && wallet.orders.some((order) => order.reference === state.receipt!.reference)) return <Navigate to={`/orders/${encodeURIComponent(state.receipt.reference)}/confirmation`} replace />
  if (state.receipt && event) return <CheckoutResult event={event} receipt={state.receipt} />
  if (outcome && event) return <CheckoutResult event={event} outcome={outcome} />
  if (!event || !state.items.length || state.expired || state.expiresAt !== null && state.expiresAt <= now) return <BookingEmpty step={3} event={event} />
  if (!live || event.status !== 'available' || Date.parse(event.date) <= now) return <BookingEmpty step={3} event={event} blocked />
  if (session.status === 'guest') return <BookingShell step={3} event={event} title={t.signInToBuy} lead={t.signInLead}><section className="booking-panel booking-missing-names"><Icon name="user" size={42} /><Link className="home-button" to={`/login?returnTo=${encodeURIComponent(`/events/${event.id}/tickets`)}`}>{t.signInToBuy}<Icon name="arrow" size={18} /></Link></section></BookingShell>
  if (state.items.some((item) => !validAttendee(names[item.key] ?? ''))) return <BookingShell step={3} event={event} title={t.missingNamesTitle} lead={t.missingNamesLead}><div className="booking-layout"><section className="booking-panel booking-missing-names"><Icon name="user" size={42} /><Link className="home-button" to="/cart">{t.returnCart}<Icon name="arrow" size={18} /></Link></section><OrderSummary event={event} showItems /></div></BookingShell>

  return <BookingShell step={3} event={event} title={t.checkoutTitle} lead={t.checkoutLead}>
    <form className="booking-layout" noValidate onSubmit={submit} aria-busy={processing}>
      <div className="booking-checkout-main">
        <section className="booking-panel" aria-labelledby="booking-review-title"><header className="booking-panel-heading"><p className="discovery-eyebrow">01 / {t.stepCart}</p><h2 id="booking-review-title">{t.review}</h2></header><ol className="booking-review-list">{state.items.map((item, index) => <li key={item.key}><span className="booking-review-index" aria-hidden="true">{bookingNumber(index + 1, lang)}</span><div><TicketDescription item={item} eventId={event.id} /><span className="booking-review-name"><bdi>{names[item.key].trim()}</bdi></span></div><Icon name="ticket" size={21} /></li>)}</ol><Link className="home-text-link" to="/cart">{t.editSelection}<Icon name="arrow" size={16} /></Link></section>
        <section className="booking-panel booking-payment-panel" aria-labelledby="booking-payment-title"><header className="booking-panel-heading"><p className="discovery-eyebrow">02 / {isFree ? t.free : t.paymentMethod}</p><h2 id="booking-payment-title">{isFree ? t.freePaymentTitle : stripeMode ? (lang === 'ar' ? 'الدفع بالبطاقة' : 'Pay by card') : t.paymentTitle}</h2><p>{isFree ? t.freePaymentLead : stripeMode ? (lang === 'ar' ? 'أدخل بيانات بطاقة Visa أو Mastercard.' : 'Enter your Visa or Mastercard details.') : t.paymentLead}</p></header>
          {stripeMode ? <StripeCardForm ref={card} publishableKey={payConfig!.publishableKey!} amount={total} disabled={processing} /> : !isFree && !payConfig ? <p className="booking-subtle-note" role="status">{lang === 'ar' ? 'جارٍ تحميل طرق الدفع…' : 'Loading payment options…'}</p> : isFree ? <div className="booking-free-payment"><Icon name="ticket" size={26} /><div><strong>{paymentMethodName('free', lang)}</strong><p>{t.freePaymentNote}</p></div></div> : <>
            <PaymentMethods method={method} onChange={(value) => { setMethod(value); setMethodError(false) }} disabled={processing} error={methodError} />
            <details className="booking-simulation-controls"><summary>{t.simulationTools}</summary><p>{t.simulationLead}</p><fieldset className="booking-outcomes" disabled={processing}><legend>{t.outcome}</legend>{(['success', 'declined', 'timeout'] as const).map((value) => <label key={value} className={choice === value ? 'is-selected' : ''}><input type="radio" name="sample-payment-outcome" value={value} checked={choice === value} onChange={() => setChoice(value)} /><span>{value === 'success' ? t.successOption : value === 'declined' ? t.declineOption : t.timeoutOption}</span></label>)}</fieldset></details>
          </>}
        </section>
        <section className="booking-panel" aria-labelledby="booking-policy-section-title"><header className="booking-panel-heading"><p className="discovery-eyebrow">03 / {t.stepCheckout}</p><h2 id="booking-policy-section-title">{t.policies}</h2><p>{t.policyLead}</p></header><button id="booking-read-policies" className="home-outline-button" type="button" aria-haspopup="dialog" aria-controls="booking-policy-dialog" disabled={processing} onClick={() => setPolicyOpen(true)}>{t.readPolicies}<Icon name="arrow" size={16} /></button><label className="booking-policy-checkbox"><input id="booking-policy-accept" type="checkbox" checked={accepted} disabled={!reviewed || processing} onChange={(event) => { setAccepted(event.target.checked); setPolicyError(false) }} aria-describedby={policyError ? 'booking-policy-error' : undefined} />{t.policyAccept}</label>{policyError && <p id="booking-policy-error" className="booking-field-error" role="alert">{t.policyRequired}</p>}</section>
      </div>
      <OrderSummary event={event}><div className="booking-payment-review" role="status"><span>{t.paymentMethod}</span><strong>{isFree ? paymentMethodName('free', lang) : stripeMode ? 'Stripe' : method ? paymentMethodName(method, lang) : t.choosePaymentMethod}</strong></div>{serverError && <p className="booking-error" role="alert">{serverError}</p>}<PolicyLinks newTab /><button className="home-button booking-full-button" type="submit" disabled={processing}>{processing ? <><span className="booking-spinner" aria-hidden="true" />{t.processing}</> : <>{isFree ? t.reserveFree : t.pay}<Icon name="arrow" size={18} /></>}</button><p className="booking-subtle-note" role="status">{processing ? t.processing : stripeMode ? (lang === 'ar' ? 'وضع اختبار Stripe: لا يُخصم أي مبلغ حقيقي.' : 'Stripe test mode: no real money is taken.') : t.paymentNote}</p></OrderSummary>
      {policyOpen && <PolicyDialog event={event} onClose={() => setPolicyOpen(false)} onAccept={() => { setAccepted(true); setReviewed(true); setPolicyError(false); setPolicyOpen(false) }} />}
    </form>
  </BookingShell>
}
