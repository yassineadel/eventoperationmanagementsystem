type Tone = 'good' | 'ok' | 'warn' | 'bad'

type Props = { label: string; value: string; unit?: string; hint?: string; tone?: Tone; accent?: boolean }

export function Kpi({ label, value, unit, hint, tone, accent }: Props) {
  return (
    <div className={`kpi ${accent ? 'accent' : ''} ${tone ? `tone-${tone}` : ''}`}>
      <span className="kpi-label">{label}</span>
      <strong className="kpi-value">
        {value}
        {unit && <small>{unit}</small>}
      </strong>
      {hint && <span className="kpi-hint">{hint}</span>}
    </div>
  )
}
