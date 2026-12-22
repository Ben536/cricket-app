/**
 * Pinhole camera and pitch calibration.
 *
 * WORLD FRAME (metres, right-handed) - used everywhere in src/vision:
 *   origin = middle-stump base at the batting end
 *   +y = towards the bowler, +z = up
 *   +x = to the RIGHT of someone at the stumps facing the bowler
 *        (off side for a right-hander)
 * The scoring app's field frame has +x the other way (see CLAUDE.md), but the
 * engine's ANGLE is +off for a right-hander, so angle = atan2(x, y) here and
 * needs no hand-dependent flip: it is a physical direction, and the app
 * already mirrors the fielders for a left-hander.
 */
import { levenbergMarquardt } from './lm'

export type Vec3 = [number, number, number]
export interface Pixel { u: number; v: number }

export interface Camera {
  position: Vec3
  yaw: number     // radians, 0 = looking at the bowler, + = towards +x
  pitch: number   // radians, + = up
  roll: number
  focal: number   // pixels
  width: number
  height: number
}

export type Placement = 'behind-batter' | 'bowlers-end'

export const PITCH = {
  length: 20.12,
  stumpHalfWidth: 0.1143,
  stumpHeight: 0.711,
  poppingCrease: 1.22,
  returnCrease: 1.32,
} as const

interface Axes { right: Vec3; up: Vec3; forward: Vec3 }

export function cameraAxes(c: Pick<Camera, 'yaw' | 'pitch' | 'roll'>): Axes {
  const sy = Math.sin(c.yaw), cy = Math.cos(c.yaw), sp = Math.sin(c.pitch), cp = Math.cos(c.pitch)
  const forward: Vec3 = [sy * cp, cy * cp, sp]
  const r0: Vec3 = [cy, -sy, 0]
  const u0: Vec3 = [-sy * sp, -cy * sp, cp]
  const cr = Math.cos(c.roll), sr = Math.sin(c.roll)
  return {
    forward,
    right: [cr * r0[0] + sr * u0[0], cr * r0[1] + sr * u0[1], cr * r0[2] + sr * u0[2]],
    up: [cr * u0[0] - sr * r0[0], cr * u0[1] - sr * r0[1], cr * u0[2] - sr * r0[2]],
  }
}

export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

/** World point -> pixel + depth. Depth <= 0 means behind the camera. */
export function makeProjector(c: Camera): (p: Vec3) => Pixel & { depth: number } {
  const { right, up, forward } = cameraAxes(c)
  const cx = c.width / 2, cy = c.height / 2
  return (p) => {
    const d: Vec3 = [p[0] - c.position[0], p[1] - c.position[1], p[2] - c.position[2]]
    const depth = dot(d, forward)
    const z = Math.max(depth, 0.05) // keeps the solver finite behind the lens
    return { u: cx + (c.focal * dot(d, right)) / z, v: cy - (c.focal * dot(d, up)) / z, depth }
  }
}

export interface Landmark {
  id: string
  label: string
  /** Left/right are AS SEEN ON SCREEN; the solver maps them by placement */
  side: 'left' | 'right'
  x: number
  y: number
  z: number
  required: boolean
}

const pair = (id: string, label: string, x: number, y: number, z: number, required: boolean): Landmark[] => [
  { id: `${id}-l`, label: `${label}, left`, side: 'left', x, y, z, required },
  { id: `${id}-r`, label: `${label}, right`, side: 'right', x, y, z, required },
]

/** What the user taps, in order. */
export const LANDMARKS: Landmark[] = [
  ...pair('bat-base', "Batter's stumps: bottom outside edge", PITCH.stumpHalfWidth, 0, 0, true),
  ...pair('bat-top', "Batter's stumps: top outside edge", PITCH.stumpHalfWidth, 0, PITCH.stumpHeight, true),
  ...pair('crease', "Batter's crease: where the popping and return creases cross", PITCH.returnCrease, PITCH.poppingCrease, 0, false),
  ...pair('bowl-base', "Bowler's stumps: bottom outside edge", PITCH.stumpHalfWidth, PITCH.length, 0, false),
  ...pair('bowl-top', "Bowler's stumps: top outside edge", PITCH.stumpHalfWidth, PITCH.length, PITCH.stumpHeight, false),
]

export function landmarkWorld(l: Landmark, placement: Placement): Vec3 {
  const screenRight = placement === 'behind-batter' ? 1 : -1
  return [(l.side === 'right' ? 1 : -1) * screenRight * l.x, l.y, l.z]
}

export interface Calibration {
  camera: Camera
  placement: Placement
  /** RMS distance between the taps and the solved pitch, pixels */
  rmsPx: number
}

export type CalibrationResult =
  | { ok: true; calibration: Calibration }
  | { ok: false; reason: string }

// A phone's 1x lens in video mode covers about 65 degrees across the long
// side. Used as a soft prior: near-planar taps cannot separate focal length
// from distance on their own.
const TYPICAL_LONG_FOV = (65 * Math.PI) / 180
const LOG_FOCAL_SIGMA = 0.12
const TAP_SIGMA_FRACTION = 1.5 / 1280

export function calibrate(
  taps: Record<string, Pixel>,
  placement: Placement,
  width: number,
  height: number,
): CalibrationResult {
  const used = LANDMARKS.filter((l) => taps[l.id])
  if (LANDMARKS.some((l) => l.required && !taps[l.id])) {
    return { ok: false, reason: "All four corners of the batter's stumps are needed." }
  }
  if (used.length < 6) {
    return { ok: false, reason: "Mark at least two more points (creases or the bowler's stumps) so distance can be measured." }
  }
  const world = used.map((l) => landmarkWorld(l, placement))
  const pixels = used.map((l) => taps[l.id])
  const long = Math.max(width, height)
  const f0 = long / 2 / Math.tan(TYPICAL_LONG_FOV / 2)
  const sigma = TAP_SIGMA_FRACTION * long

  const toCamera = (p: number[]): Camera => ({
    position: [p[0], p[1], p[2]], yaw: p[3], pitch: p[4], roll: p[5], focal: f0 * Math.exp(p[6]), width, height,
  })
  const residuals = (p: number[]) => {
    const project = makeProjector(toCamera(p))
    const out: number[] = []
    world.forEach((w, i) => {
      const q = project(w)
      out.push((q.u - pixels[i].u) / sigma, (q.v - pixels[i].v) / sigma)
      if (q.depth < 0.3) out.push(100 * (0.3 - q.depth)); else out.push(0)
    })
    out.push(p[6] / LOG_FOCAL_SIGMA, p[5] / 0.35)
    return out
  }

  let best: { params: number[]; cost: number } | null = null
  const ys = placement === 'behind-batter' ? [-2.5, -5, -9] : [9, 16, 24]
  for (const y of ys) for (const x of [-1.5, 0, 1.5]) for (const z of [1.2, 2.5]) {
    // Aim at the batting crease from each guess
    const dx = -x, dy = 1 - y, dz = 0.4 - z
    const start = [x, y, z, Math.atan2(dx, dy), Math.atan2(dz, Math.hypot(dx, dy)), 0, 0]
    const r = levenbergMarquardt(residuals, start, [1e-4, 1e-4, 1e-4, 1e-5, 1e-5, 1e-5, 1e-5])
    if (!best || r.cost < best.cost) best = r
  }
  if (!best || !Number.isFinite(best.cost)) return { ok: false, reason: 'Could not solve the camera position.' }

  const camera = toCamera(best.params)
  const project = makeProjector(camera)
  let sq = 0
  world.forEach((w, i) => {
    const q = project(w)
    sq += (q.u - pixels[i].u) ** 2 + (q.v - pixels[i].v) ** 2
  })
  const rmsPx = Math.sqrt(sq / world.length)
  if (rmsPx > 0.008 * long) {
    return { ok: false, reason: `The points don't fit a pitch (${rmsPx.toFixed(0)}px out). Check left/right and which end the phone is at.` }
  }
  const onRightSide = placement === 'behind-batter' ? camera.position[1] < 0 : camera.position[1] > 2
  if (!onRightSide || camera.position[2] < 0) {
    return { ok: false, reason: 'That puts the phone somewhere impossible. Check which end it is at and re-mark the points.' }
  }
  return { ok: true, calibration: { camera, placement, rmsPx } }
}

/** Rescale a camera to another resolution of the same view. */
export function scaleCamera(c: Camera, width: number, height: number): Camera {
  return { ...c, focal: (c.focal * width) / c.width, width, height }
}
