/** The app's own scoring path: field preset -> fielding engine -> words. */
import { calculateFielderZones, DEFAULT_BOUNDARY_RADIUS, FIELD_PRESET_POSITIONS, fieldToScreen, screenToField } from '../src/fieldZones'
import { calculateTrajectory, simulateDelivery, type SimulationResult } from '../src/gameEngine'

export const PRESETS = Object.keys(FIELD_PRESET_POSITIONS)

/** Map position with the bowler at the TOP, matching the camera's view. */
export const toMap = (x: number, y: number) => { const s = fieldToScreen(x, y); return { x: 100 - s.x, y: 100 - s.y } }

export function fielders(preset: string) {
  const seen: Record<string, number> = {}
  return FIELD_PRESET_POSITIONS[preset].map((f) => {
    const zone = calculateFielderZones([f], false)[0]
    const base = zone?.zoneName || 'Fielder', n = (seen[base] = (seen[base] ?? 0) + 1)
    return { ...screenToField(f.x, f.y), name: n === 1 ? base : `${base} ${n}`, short: zone?.shortName ?? '' }
  })
}

export function play(speed: number, angle: number, elevation: number, preset: string, seed: number): SimulationResult {
  const t = calculateTrajectory(speed, angle, elevation)
  return {
    ...simulateDelivery(speed, angle, elevation, t.landing_x, t.landing_y, t.projected_distance, t.max_height,
      fielders(preset), DEFAULT_BOUNDARY_RADIUS, 'medium', seed),
    trajectory: t,
  }
}

export function words(r: SimulationResult): string {
  const who = r.fielder_involved
  if (r.outcome === 'caught') return `Caught, ${who}`
  if (r.outcome === '6') return 'Six'
  if (r.is_boundary) return 'Four'
  const runs = r.runs === 0 ? 'No run' : r.runs === 1 ? '1 run' : `${r.runs} runs`
  const how = r.outcome === 'dropped' ? 'Dropped, ' : r.outcome === 'misfield' ? 'Misfield, ' : ''
  return `${how}${runs}${who ? ` (${who})` : ''}`.replace(/^\w/, (c) => c.toUpperCase())
}
