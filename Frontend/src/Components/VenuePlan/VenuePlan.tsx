// A standing venue drawn as a floor plan: the stage (with its runway), and every zone where it really
// is, including zones that aren't rectangles. Shared by the booking page (pick a zone) and the admin
// console (preview a venue). Positions use the layout's 0-100 plan space (Backend venue layouts).
import type { CSSProperties, KeyboardEvent } from 'react'
import './VenuePlan.css'

export type PlanBox = { x: number; y: number; width: number; height: number }
export type PlanPoint = [number, number]

/**
 * available / selected: on sale (selected is the one chosen); full: sold out;
 * off: drawn but not sold for this event; invitation: kept for invited guests.
 */
export type PlanZoneState = 'available' | 'selected' | 'full' | 'off' | 'invitation'

export type PlanZone = PlanBox & {
  key: string
  label: string
  points?: PlanPoint[] | null
  state: PlanZoneState
  detail?: string // a short second line, e.g. "300 remaining"
  tone?: string // a colour class from the page (booking: tone-violet …), which sets --zone-color
  color?: string // or a colour (console: the venue category's colour)
}

export type VenuePlanData = {
  aspect: number // width ÷ height
  stage: { area?: PlanBox; runway?: PlanBox }
  zones: PlanZone[]
}

type Props = {
  plan: VenuePlanData
  title: string
  stageLabel: string
  onSelect?: (key: string) => void
  className?: string
}

const centre = (z: PlanZone): PlanPoint => {
  if (!z.points?.length) return [z.x + z.width / 2, z.y + z.height / 2]
  // the middle of the outline's corners is close enough for a label in a convex zone
  const [sx, sy] = z.points.reduce(([ax, ay], [px, py]) => [ax + px, ay + py], [0, 0])
  return [sx / z.points.length, sy / z.points.length]
}

export default function VenuePlan({ plan, title, stageLabel, onSelect, className = '' }: Props) {
  const { area, runway } = plan.stage
  const aspect = plan.aspect > 0 ? plan.aspect : 1.2
  const height = 100 / aspect
  const y = (v: number) => v / aspect // plan space is 0-100 on both sides; the drawing keeps the real proportions
  const shape = (z: PlanZone) => (z.points?.length
    ? <polygon className="vp-shape" points={z.points.map(([px, py]) => `${px},${y(py)}`).join(' ')} />
    : <rect className="vp-shape" x={z.x} y={y(z.y)} width={z.width} height={y(z.height)} rx={0.8} />)
  return (
    <svg className={`vp ${className}`} viewBox={`0 0 100 ${height}`} role="group" aria-label={title} preserveAspectRatio="xMidYMid meet">
      <defs>
        <pattern id="vp-grid" width="2.5" height="2.5" patternUnits="userSpaceOnUse">
          <path d="M 2.5 0 L 0 0 0 2.5" className="vp-grid-line" />
        </pattern>
        <pattern id="vp-hatch" width="1.6" height="1.6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="1.6" className="vp-hatch-line" />
        </pattern>
        <linearGradient id="vp-stage" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#17123a" />
          <stop offset="1" stopColor="#2f5bd8" />
        </linearGradient>
      </defs>
      <rect className="vp-paper" x="0" y="0" width="100" height={height} rx="1.5" />
      <rect x="0" y="0" width="100" height={height} fill="url(#vp-grid)" rx="1.5" />

      {plan.zones.map((z) => {
        const [cx, middle] = centre(z)
        // the runway runs into the zone in front of the stage: put that zone's label below the runway
        const underRunway = runway && cx >= runway.x - 3 && cx <= runway.x + runway.width + 3 && runway.y + runway.height > z.y && runway.y < z.y + z.height
        const cy = underRunway ? (runway.y + runway.height + z.y + z.height) / 2 : middle
        const interactive = !!onSelect && (z.state === 'available' || z.state === 'selected')
        // a tall, narrow zone gets its label turned on its side, as on the venue drawing
        const vertical = z.height > z.width * 1.6 && !z.points
        const room = vertical ? y(z.height) : z.width
        const size = Math.max(1.6, Math.min(3.6, (room * 0.8) / Math.max(4, z.label.length * 0.62)))
        const select = () => onSelect?.(z.key)
        const onKey = (e: KeyboardEvent) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select() }
        }
        return (
          <g key={z.key}
            className={`vp-zone is-${z.state}${interactive ? ' is-interactive' : ''} ${z.tone ?? ''}`}
            style={z.color ? ({ '--zone-color': z.color } as CSSProperties) : undefined}
            {...(interactive ? { role: 'button', tabIndex: 0, 'aria-pressed': z.state === 'selected', onClick: select, onKeyDown: onKey } : { role: 'img' })}
            aria-label={[z.label, z.detail].filter(Boolean).join(', ')}>
            {shape(z)}
            {(z.state === 'full' || z.state === 'invitation' || z.state === 'off') && <g className="vp-hatch">{shape(z)}</g>}
            <g transform={`translate(${cx} ${y(cy)})${vertical ? ' rotate(90)' : ''}`} className="vp-text" aria-hidden="true">
              <text className="vp-label" y={z.detail ? -size * 0.2 : size * 0.35} fontSize={size}>{z.label}</text>
              {z.detail && <text className="vp-detail" y={size * 1.05} fontSize={size * 0.52}>{z.detail}</text>}
            </g>
          </g>
        )
      })}

      {area && <g className="vp-stage" aria-hidden="true">
        {/* speakers either side, as on the venue drawing */}
        <rect className="vp-speaker" x={area.x - 2.2} y={y(area.y + area.height * 0.25)} width="2.2" height={y(area.height * 0.5)} rx="0.4" />
        <rect className="vp-speaker" x={area.x + area.width} y={y(area.y + area.height * 0.25)} width="2.2" height={y(area.height * 0.5)} rx="0.4" />
        <rect x={area.x} y={y(area.y)} width={area.width} height={y(area.height)} rx="1.4" fill="url(#vp-stage)" />
        {runway && <rect x={runway.x} y={y(runway.y) - 0.6} width={runway.width} height={y(runway.height) + 0.6} rx="0.8" fill="url(#vp-stage)" />}
        <text className="vp-stage-label" x={area.x + area.width / 2} y={y(area.y + area.height / 2) + 1.2} fontSize="3.4">{stageLabel}</text>
      </g>}
    </svg>
  )
}
