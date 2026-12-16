import { useCallback, useEffect, useRef, useState } from 'react'
import { runner, type StartOptions } from './api'
import type { Phase, Run, RunnerLoad, RunSummary, Status, StreamEvent, TimelinePoint } from './types'

export type Live = {
  run: Run
  phase: Phase | null
  /** Points for the level being measured now */
  points: TimelinePoint[]
  elapsedMs: number
  totalMs: number | null
  issued: number
  quota: number | null
  /** Load generator CPU and event-loop lag in the latest second */
  runner: RunnerLoad | null
}

/** Everything the dashboard knows about the runner, kept current by the live stream. */
export function useLab() {
  const [status, setStatus] = useState<Status | null>(null)
  const [connected, setConnected] = useState(false)
  const [live, setLive] = useState<Live | null>(null)
  const [runs, setRuns] = useState<RunSummary[]>([])
  const [error, setError] = useState<string | null>(null)
  const [lastFinished, setLastFinished] = useState<{ run: Run; file: string | null } | null>(null)
  const liveRef = useRef<Live | null>(null)
  liveRef.current = live

  const refresh = useCallback(async () => {
    try {
      const [s, r] = await Promise.all([runner.status(), runner.runs()])
      setStatus(s)
      setRuns(r)
      setError(null)
      if (s.running && !liveRef.current) {
        const ticks = s.running.ticks
        const lastTick = ticks.at(-1)
        setLive({
          run: s.running.run,
          phase: s.running.phase,
          points: ticks.map((t) => t.point),
          elapsedMs: lastTick?.elapsedMs ?? 0,
          totalMs: lastTick?.totalMs ?? null,
          issued: lastTick?.issued ?? 0,
          quota: lastTick?.quota ?? null,
          runner: lastTick?.runner ?? null,
        })
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [])

  useEffect(() => {
    void refresh()
    const onEvent = (event: StreamEvent) => {
      switch (event.type) {
        case 'start':
          setLastFinished(null)
          setLive({ run: event.run, phase: null, points: [], elapsedMs: 0, totalMs: null, issued: 0, quota: null, runner: null })
          break
        case 'phase':
          setLive((l) => {
            if (!l) return l
            // A new suite or level starts a fresh chart; warm-up -> measure keeps it
            const sameLevel = l.phase?.suite === event.phase.suite && l.phase?.level === event.phase.level && l.phase?.pool === event.phase.pool && l.phase?.mode === event.phase.mode
            const reset = !sameLevel || event.phase.state !== 'measure'
            return { ...l, phase: event.phase, ...(reset ? { points: [], elapsedMs: 0, issued: 0, quota: null, runner: null } : {}) }
          })
          break
        case 'warnings':
          setLive((l) => l && { ...l, run: { ...l.run, warnings: event.warnings } })
          break
        case 'tick':
          if (event.tick.phase === 'measure') {
            const tick = event.tick
            setLive((l) => l && { ...l, points: [...l.points, tick.point], elapsedMs: tick.elapsedMs, totalMs: tick.totalMs, issued: tick.issued, quota: tick.quota, runner: tick.runner ?? l.runner })
          }
          break
        case 'level-done':
          setLive((l) => l && { ...l, run: { ...l.run, results: [...l.run.results, event.result] } })
          break
        case 'error':
          setError(event.message)
          break
        case 'done':
          setLive(null)
          setLastFinished({ run: event.run, file: event.file })
          void refresh()
          break
      }
    }
    return runner.subscribe(onEvent, (ok) => {
      setConnected(ok)
      if (ok) void refresh()
    })
  }, [refresh])

  const start = useCallback(async (options: StartOptions) => {
    setError(null)
    try {
      await runner.start(options)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [])

  const stop = useCallback(async () => {
    try {
      await runner.stop()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [])

  return { status, connected, live, runs, error, lastFinished, start, stop, refresh, dismissError: () => setError(null) }
}

/** Loads full runs by file name, with a small cache so switching views is instant. */
export function useRunLoader() {
  const cache = useRef(new Map<string, Run>())
  return useCallback(async (file: string) => {
    const hit = cache.current.get(file)
    if (hit) return hit
    const run = await runner.run(file)
    cache.current.set(file, run)
    return run
  }, [])
}
