import { useId, useMemo, useState, type MouseEvent } from 'react'
import { ms, num } from '../format'

/** Round, human axis ticks: 0, 250, 500, 750, 1000 */
const niceTicks = (max: number, count = 4) => {
  if (max <= 0) return [0, 1]
  const raw = max / count
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step)
}

export type LineSeries = { name: string; color: string; values: (number | null)[]; area?: boolean }

/**
 * Live latency chart: lines for percentiles over seconds, with throughput bars underneath.
 * Hovering shows the exact values for that second.
 */
export function LiveChart({ series, bars, barLabel = 'req/s', height = 280 }: { series: LineSeries[]; bars?: number[]; barLabel?: string; height?: number }) {
  const gradientId = useId()
  const [hover, setHover] = useState<number | null>(null)
  const width = 760
  const pad = { top: 18, right: 56, bottom: 30, left: 58 }
  const length = Math.max(2, ...series.map((s) => s.values.length), bars?.length ?? 0)
  const yMax = Math.max(1, ...series.flatMap((s) => s.values.filter((v): v is number => v != null)))
  const ticks = niceTicks(yMax)
  const top = ticks.at(-1)!
  const barMax = Math.max(1, ...(bars ?? [0]))
  const barTicks = niceTicks(barMax, 3)
  const barTop = barTicks.at(-1)!
  const innerW = width - pad.left - pad.right
  const innerH = height - pad.top - pad.bottom
  const x = (i: number) => pad.left + (i / (length - 1)) * innerW
  const y = (v: number) => pad.top + innerH - (v / top) * innerH
  const barH = (v: number) => (v / barTop) * innerH * 0.45
  const slot = innerW / length

  const path = (values: (number | null)[]) => {
    let d = ''
    let pen = false
    values.forEach((v, i) => {
      if (v == null) return void (pen = false)
      d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`
      pen = true
    })
    return d
  }

  const onMove = (event: MouseEvent<SVGRectElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    const rel = ((event.clientX - box.left) / box.width) * innerW
    setHover(Math.max(0, Math.min(length - 1, Math.round((rel / innerW) * (length - 1)))))
  }

  return (
    <div className="chart">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Latency per second">
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#4c7dff" stopOpacity="0.28" />
            <stop offset="1" stopColor="#4c7dff" stopOpacity="0" />
          </linearGradient>
        </defs>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.left} x2={width - pad.right} y1={y(t)} y2={y(t)} className="grid" />
            <text x={pad.left - 10} y={y(t) + 4} className="axis" textAnchor="end">{ms(t)}</text>
          </g>
        ))}
        {bars && barTicks.slice(1).map((t) => (
          <text key={t} x={width - pad.right + 10} y={pad.top + innerH - barH(t) + 4} className="axis axis-bars">{num(t)}</text>
        ))}
        {bars?.map((v, i) => (
          <rect key={i} x={pad.left + i * slot + slot * 0.18} width={slot * 0.64} y={pad.top + innerH - barH(v)} height={barH(v)} rx={Math.min(4, slot * 0.2)} className="bar-throughput" />
        ))}
        {series.filter((s) => s.area).map((s) => {
          const d = path(s.values)
          const firstIndex = s.values.findIndex((v) => v != null)
          const lastIndex = s.values.length - 1 - [...s.values].reverse().findIndex((v) => v != null)
          if (!d || firstIndex < 0) return null
          return <path key={`${s.name}-area`} d={`${d}L${x(lastIndex)},${pad.top + innerH}L${x(firstIndex)},${pad.top + innerH}Z`} fill={`url(#${gradientId})`} />
        })}
        {series.map((s) => (
          <path key={s.name} d={path(s.values)} fill="none" stroke={s.color} strokeWidth={2.6} strokeLinejoin="round" strokeLinecap="round" />
        ))}
        <text x={pad.left} y={height - 8} className="axis">0 s</text>
        <text x={width - pad.right} y={height - 8} className="axis" textAnchor="end">{length - 1} s</text>
        {hover != null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={pad.top} y2={pad.top + innerH} className="crosshair" />
            {series.map((s) => s.values[hover] != null && <circle key={s.name} cx={x(hover)} cy={y(s.values[hover]!)} r={4.5} fill="#fff" stroke={s.color} strokeWidth={2.5} />)}
          </g>
        )}
        <rect x={pad.left} y={pad.top} width={innerW} height={innerH} fill="transparent" onMouseMove={onMove} onMouseLeave={() => setHover(null)} />
      </svg>
      {hover != null && (
        <div className="chart-tip" style={{ left: `${(x(hover) / width) * 100}%` }}>
          <strong>Second {hover}</strong>
          {series.map((s) => (
            <span key={s.name}><i style={{ background: s.color }} />{s.name} {ms(s.values[hover])}</span>
          ))}
          {bars && <span><i className="swatch-bars" />{num(bars[hover])} {barLabel}</span>}
        </div>
      )}
      <div className="legend">
        {series.map((s) => (
          <span key={s.name}><i style={{ background: s.color }} />{s.name}</span>
        ))}
        {bars && <span><i className="swatch-bars" />{barLabel}</span>}
      </div>
    </div>
  )
}

export type BarGroup = { label: string; sub?: string; values: { name: string; value: number | null; color: string }[] }

/** Grouped vertical bars, e.g. p50 and p95 for each traffic level. */
export function GroupedBars({ groups, height = 300, width = 520, labelSeries }: { groups: BarGroup[]; height?: number; width?: number; labelSeries?: string }) {
  const pad = { top: 28, right: 8, bottom: 46, left: 58 }
  const innerW = width - pad.left - pad.right
  const innerH = height - pad.top - pad.bottom
  const max = Math.max(1, ...groups.flatMap((g) => g.values.map((v) => v.value ?? 0)))
  const ticks = useMemo(() => niceTicks(max), [max])
  const top = ticks.at(-1)!
  const y = (v: number) => pad.top + innerH - (v / top) * innerH
  const groupW = innerW / Math.max(1, groups.length)
  const n = Math.max(1, ...groups.map((g) => g.values.length))
  const barW = Math.min(40, (groupW * 0.72) / n)

  return (
    <div className="chart">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Latency by traffic level">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.left} x2={width - pad.right} y1={y(t)} y2={y(t)} className="grid" />
            <text x={pad.left - 10} y={y(t) + 4} className="axis" textAnchor="end">{ms(t)}</text>
          </g>
        ))}
        {groups.map((g, gi) => {
          const start = pad.left + gi * groupW + (groupW - barW * g.values.length - (g.values.length - 1) * 6) / 2
          return (
            <g key={g.label}>
              {g.values.map((v, vi) => {
                const bx = start + vi * (barW + 6)
                const value = v.value ?? 0
                return (
                  <g key={v.name} className="bar-group">
                    <rect x={bx} y={y(value)} width={barW} height={Math.max(0, pad.top + innerH - y(value))} rx={6} fill={v.color}>
                      <title>{`${g.label} ${v.name}: ${ms(v.value)}`}</title>
                    </rect>
                    {(!labelSeries || labelSeries === v.name) && (
                      <text x={bx + barW / 2} y={y(value) - 7} textAnchor="middle" className="bar-value">{ms(v.value)}</text>
                    )}
                  </g>
                )
              })}
              <text x={pad.left + gi * groupW + groupW / 2} y={height - 24} textAnchor="middle" className="group-label">{g.label}</text>
              {g.sub && <text x={pad.left + gi * groupW + groupW / 2} y={height - 8} textAnchor="middle" className="axis">{g.sub}</text>}
            </g>
          )
        })}
      </svg>
    </div>
  )
}

/** Tiny inline trend line for tables and cards. */
export function Sparkline({ values, color = '#4c7dff' }: { values: (number | null)[]; color?: string }) {
  const clean = values.map((v) => v ?? 0)
  const max = Math.max(1, ...clean)
  const w = 96
  const h = 26
  const d = clean.map((v, i) => `${i ? 'L' : 'M'}${((i / Math.max(1, clean.length - 1)) * w).toFixed(1)},${(h - 2 - (v / max) * (h - 4)).toFixed(1)}`).join('')
  return (
    <svg className="sparkline" viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <path d={d} fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
