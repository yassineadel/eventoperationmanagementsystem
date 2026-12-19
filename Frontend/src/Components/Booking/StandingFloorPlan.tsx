// The standing ticket page's floor plan: the venue drawn as it is, each zone showing what's left.
// Tapping a zone on sale picks it in the list below, where the quantity is chosen.
import type { Event } from '../Homepage/types'
import { usePreferences } from '../Auth/preferences'
import VenuePlan, { type PlanZone, type PlanZoneState } from '../VenuePlan/VenuePlan'
import { useBooking } from './bookingContext'
import { categoryRemaining, type Selection } from './bookingModel'
import { getBookingCatalogue, type CataloguePlan } from './catalogue'
import { bookingNumber } from './strings'
import { useBookingStrings } from './liveStrings'

type Props = { event: Event; plan: CataloguePlan; items: Selection[]; zone: string; onZone: (categoryId: string) => void }

export default function StandingFloorPlan({ event, plan, items, zone, onZone }: Props) {
  const { lang } = usePreferences()
  const t = useBookingStrings(event.id)
  const { state } = useBooking()
  const catalogue = getBookingCatalogue(event.id)!

  const zones: PlanZone[] = plan.zones.map((z) => {
    const category = z.categoryId ? catalogue.categories.find((c) => c.id === z.categoryId) : undefined
    const remaining = category ? categoryRemaining(state, event.id, category.id) - items.filter((item) => item.categoryId === category.id).length : 0
    const zoneState: PlanZoneState = z.invitationOnly ? 'invitation'
      : !category ? 'off'
      : remaining <= 0 ? 'full'
      : zone === category.id ? 'selected' : 'available'
    const detail = zoneState === 'invitation' ? t.invitationOnly
      : zoneState === 'off' ? t.notOnSale
      : zoneState === 'full' ? t.soldOut
      : `${bookingNumber(remaining, lang)} ${t.remaining}`
    return {
      key: category?.id ?? z.key, label: category?.name[lang] ?? z.label, x: z.x, y: z.y, width: z.width, height: z.height, points: z.points,
      state: zoneState, detail, tone: category ? `tone-${category.color}` : z.invitationOnly ? 'vp-tone-invite' : undefined,
    }
  })
  const invitationZones = plan.zones.filter((z) => z.invitationOnly)

  return (
    <section className="booking-zone-map booking-panel booking-floor" aria-labelledby="zone-map-title">
      <header className="booking-panel-heading">
        <p className="discovery-eyebrow">{t.standing}</p>
        <h2 id="zone-map-title">{t.floorPlan}</h2>
        <p>{t.floorPlanLead}</p>
      </header>
      <div className="booking-floor-plan">
        <VenuePlan plan={{ aspect: plan.aspect, stage: plan.stage, zones }} title={t.floorPlan} stageLabel={t.stage} onSelect={onZone} />
      </div>
      <ul className="booking-floor-key" aria-label={t.categories}>
        {catalogue.categories.map((category) => (
          <li key={category.id} className={`tone-${category.color}${zone === category.id ? ' is-active' : ''}`}>
            <span className="booking-category-dot" aria-hidden="true" />{category.name[lang]}
          </li>
        ))}
        {invitationZones.map((z) => (
          <li key={z.key} className="vp-tone-invite is-invite" title={t.invitationOnlyLead}>
            <span className="booking-category-dot" aria-hidden="true" />{z.label}<small>{t.invitationOnly}</small>
          </li>
        ))}
      </ul>
    </section>
  )
}
