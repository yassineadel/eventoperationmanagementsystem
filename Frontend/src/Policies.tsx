import { getJson } from './lib/api'
import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import Icon from './Components/Homepage/components/Icon'
import { usePreferences } from './Components/Auth/preferences'
import './Policies.css'

const titles = {
  privacy: ["Privacy Policy","سياسة الخصوصية"],
  terms: ["Terms and Conditions","الشروط والأحكام"],
  refunds: ["Refund Policy","سياسة الاسترداد"],
}

export type Policy = keyof typeof titles
export const policyKeys = Object.keys(titles) as Policy[]

export function PolicyLinks({ newTab = false }) {
  const index = usePreferences().lang === 'ar' ? 1 : 0
  const { pathname, search, hash } = useLocation()
  const origin = newTab ? '?returnTo=' + encodeURIComponent(pathname + search + hash) : ''
  return <span className="policy-links">{policyKeys.map(key =>
    <Link key={key} to={'/' + key + origin} target={newTab ? '_blank' : undefined} rel="noopener">{titles[key][index]}</Link>
  )}</span>
}

export type Copy = { en: string; ar: string }
export type Contact = { email: string; whatsapp: string }
type Pages = Record<Policy, Copy> & { contact: Contact }
type Row = { slug: keyof Pages; content: Copy | Contact; updatedAt: string }

export function usePages(admin = false) {
  const [data, setData] = useState<{ pages: Pages; dates: Partial<Record<Policy, string>> }>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    getJson<Row[]>(admin ? '/api/admin/site-pages' : '/api/site-pages', { signal: controller.signal }).then(rows => {
      const pages = {} as Pages
      const dates: Partial<Record<Policy, string>> = {}
      for (const row of rows) {
        if (row.slug === 'contact' && 'email' in row.content) pages.contact = row.content
        else if (row.slug !== 'contact' && 'en' in row.content) {
          pages[row.slug] = row.content
          dates[row.slug] = row.updatedAt
        }
      }
      if (!pages.contact || policyKeys.some(key => !pages[key]?.en || !pages[key]?.ar || !dates[key])) {
        throw new Error('Missing site page data')
      }
      if (!controller.signal.aborted) setData({ pages, dates })
    }).catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [admin])
  return { data, failed }
}

function BackButton() {
  const navigate = useNavigate()
  const { search } = useLocation()
  const ar = usePreferences().lang === 'ar'
  function back() {
    if (window.history.state?.idx > 0) return navigate(-1)
    const from = new URLSearchParams(search).get('returnTo')
    if (from && /^\/(login|register|checkout|forgot-password|reset-password|verify-email)([?#]|$)/.test(from)) {
      // Preserve the original form in its tab when the browser allows closing this one.
      if (window.history.length === 1) window.close()
      return navigate(from, { replace: true })
    }
    navigate('/', { replace: true })
  }
  return <button type="button" className="policy-back" onClick={back}>
    <span className="discovery-back-arrow"><Icon name="arrow" size={18} /></span>
    {ar ? 'رجوع' : 'Back'}
  </button>
}

function PageStatus({ failed }: { failed: boolean }) {
  const ar = usePreferences().lang === 'ar'
  return <div className="home-container policy-page"><BackButton /><p role="status">{failed
    ? (ar ? 'تعذر تحميل الصفحة. حاول مرة أخرى.' : 'Could not load this page. Please refresh to try again.')
    : (ar ? 'جارٍ التحميل…' : 'Loading…')}</p></div>
}

export function ContactPage() {
  const ar = usePreferences().lang === 'ar'
  const { data, failed } = usePages()
  const title = ar ? 'تواصل معنا' : 'Contact Us'
  useEffect(() => { document.title = title + ' | Hafletna' }, [title])
  if (!data) return <PageStatus failed={failed} />
  const { email, whatsapp } = data.pages.contact
  const soon = ar ? 'قريبًا' : 'Coming soon'
  const cards = [
    { kind: 'email', label: ar ? 'راسلنا بالبريد الإلكتروني' : 'Email us',
      href: email && 'mailto:' + email, value: email,
      note: ar ? 'للاستفسارات التفصيلية ومتابعة الحجوزات' : 'For detailed questions and booking enquiries',
      icon: <><rect x="2" y="4" width="20" height="16" rx="3" /><path d="m3 6 9 6 9-6" /></> },
    { kind: 'whatsapp', label: ar ? 'راسلنا على واتساب' : 'WhatsApp us',
      href: whatsapp && 'https://wa.me/' + whatsapp, value: whatsapp && '+' + whatsapp,
      note: ar ? 'لأسئلة سريعة عن الفعاليات والتذاكر' : 'For quick questions about events and tickets',
      icon: <><path d="M3 21l1.4-5A9.2 9.2 0 1 1 8 19.6Z" /><path stroke="none" fill="currentColor" d="M8 7q-2 2 0 5t6 5q3 1 4-2l-3-2-1.5 1.4q-2.5-1-4-4L11 9 9.5 6.5Z" /></> },
  ]
  return <article className="home-container contact-page">
    <BackButton />
    <header className="discovery-page-heading">
      <p className="discovery-eyebrow">{ar ? 'دعم حفلتنا' : 'Hafletna support'}</p>
      <h1 className="discovery-title">{title}</h1>
      <p>{email || whatsapp
        ? (ar ? 'تحتاج إلى مساعدة؟ تواصل مع فريق حفلتنا عبر القنوات المتاحة أدناه.' : 'Need help? Reach the Hafletna team using the available options below.')
        : (ar ? 'سنستقبل أسئلتك عن الفعاليات والحجوزات قريبًا عبر البريد الإلكتروني وواتساب.' : 'Have a question about an event or booking? Email and WhatsApp support will be available here soon.')}</p>
    </header>
    <div className="contact-options">
      {cards.map(card => {
        const content = <>
          <span className="contact-icon"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">{card.icon}</svg></span>
          <span className="contact-copy"><strong>{card.label}</strong><small>{card.note}</small></span>
          <bdi className="contact-status">{card.value || soon}</bdi>
        </>
        const style = 'booking-panel contact-card'
        return card.href
          ? <a key={card.kind} className={style} href={card.href} target={card.kind === 'whatsapp' ? '_blank' : undefined} rel="noopener noreferrer">{content}</a>
          : <div key={card.kind} className={style}>{content}</div>
      })}
    </div>
  </article>
}

export default function PolicyPage({ page }: { page: Policy }) {
  const { lang } = usePreferences()
  const ar = lang === 'ar'
  const { data, failed } = usePages()
  const title = titles[page][ar ? 1 : 0]
  useEffect(() => { document.title = title + ' | Hafletna' }, [title])
  if (!data) return <PageStatus failed={failed} />
  const date = data.dates[page]!
  const lines = data.pages[page][lang].split('\n')
  return <article className="home-container policy-page">
    <BackButton />
    <h1 className="discovery-title">{title}</h1>
    <time dateTime={date}>{ar ? 'آخر تحديث' : 'Updated'} {new Date(date).toLocaleDateString(lang, { dateStyle: 'long', timeZone: 'Africa/Cairo' })}</time>
    {lines.map((line, i) => line.startsWith('## ')
      ? <h2 id={'section-' + i} key={i}>{line.slice(3)}</h2> : line.trim() && <p key={i}>{line}</p>)}
    {page === 'privacy' && <Link className="home-text-link" to="/profile/settings">{ar ? 'إعدادات الحساب' : 'Account settings'}</Link>}
    {page === 'refunds' && <Link className="home-text-link" to="/my-tickets">{ar ? 'تذاكري' : 'My Tickets'}</Link>}
  </article>
}
