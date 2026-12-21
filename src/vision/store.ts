/** Camera setup that survives a reload (iOS evicts background tabs). */
import type { Calibration } from './camera'
import type { BallColour } from './detect'

const KEY = 'cricket-app-camera'
export interface CameraSetup { calibration: Calibration | null; colour: BallColour; voice: boolean }
export const DEFAULT_SETUP: CameraSetup = { calibration: null, colour: 'red', voice: true }
const COLOURS: readonly BallColour[] = ['red', 'pink', 'white', 'yellow', 'any']

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

export function parseSetup(raw: unknown): CameraSetup {
  if (typeof raw !== 'object' || raw === null) return DEFAULT_SETUP
  const r = raw as Partial<CameraSetup>
  const c = r.calibration, k = c?.camera
  const valid = !!k && Array.isArray(k.position) && k.position.length === 3 && k.position.every(num) &&
    [k.yaw, k.pitch, k.roll, k.focal, k.width, k.height, c.rmsPx].every(num) &&
    (c.placement === 'behind-batter' || c.placement === 'bowlers-end')
  return {
    calibration: valid ? c : null,
    colour: COLOURS.includes(r.colour as BallColour) ? (r.colour as BallColour) : DEFAULT_SETUP.colour,
    voice: typeof r.voice === 'boolean' ? r.voice : DEFAULT_SETUP.voice,
  }
}

export function loadSetup(): CameraSetup {
  try { return parseSetup(JSON.parse(localStorage.getItem(KEY) ?? 'null')) } catch { return DEFAULT_SETUP }
}

export function saveSetup(s: CameraSetup): void {
  try { localStorage.setItem(KEY, JSON.stringify(s)) } catch (e) { console.error('Failed to save camera setup:', e) }
}
