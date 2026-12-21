/**
 * Single-camera 3D ball flight.
 *
 * One camera cannot see depth, but a ball in flight is not arbitrary: it obeys
 * gravity and drag, it is a known size, and it leaves from (or arrives at) the
 * batter. Those three facts fix the scale. We fit position + velocity at the
 * moment of contact, plus the contact time, to every pixel observation.
 */
import { cameraAxes, dot, makeProjector, type Camera, type Vec3 } from './camera'
import { levenbergMarquardt, solveLeastSquares } from './lm'

export const BALL_RADIUS = 0.036
const G = 9.81
// 0.5 * rho * Cd * A / m for a cricket ball
const DRAG = 0.0069

/** Where the bat meets the ball: mean and 1-sigma, metres. */
export const CONTACT_MEAN: Vec3 = [0, 1.3, 0.7]
export const CONTACT_SIGMA: Vec3 = [0.45, 0.6, 0.4]

export interface PlacePrior { mean: Vec3; sigma: Vec3 }
const AT_THE_BAT: PlacePrior = { mean: CONTACT_MEAN, sigma: CONTACT_SIGMA }
/** A ball still on its way: anywhere down the pitch. */
export const MID_PITCH: PlacePrior = { mean: [0, 9, 1], sigma: [0.7, 6, 0.7] }

export interface Observation {
  t: number        // seconds
  u: number
  v: number
  radius: number   // apparent ball radius, pixels
}

export interface Flight {
  contactTime: number
  contact: Vec3
  velocity: Vec3
  speedKmh: number
  /** Engine convention: 0 = straight back past the bowler, + = off (RH) */
  angleDeg: number
  elevationDeg: number
  rmsPx: number
  /** Weighted misfit per observation, priors included; compares hypotheses */
  misfit: number
  /** Median of measured / expected ball size. ~1 for a real ball. */
  sizeRatio: number
  used: number
  /** Metres covered between contact and the last observation used */
  travelled: number
}

/** Position dt seconds after contact (dt may be negative). RK2, 8ms steps. */
export function ballistic(p0: Vec3, v0: Vec3, dt: number): Vec3 {
  const n = Math.max(1, Math.ceil(Math.abs(dt) / 0.008))
  const h = dt / n
  let [x, y, z] = p0
  let [vx, vy, vz] = v0
  for (let i = 0; i < n; i++) {
    const s = DRAG * Math.hypot(vx, vy, vz)
    const mx = vx - 0.5 * h * s * vx, my = vy - 0.5 * h * s * vy, mz = vz - 0.5 * h * (s * vz + G)
    const m = DRAG * Math.hypot(mx, my, mz)
    x += h * mx; y += h * my; z += h * mz
    vx -= h * m * mx; vy -= h * m * my; vz -= h * (m * mz + G)
  }
  return [x, y, z]
}

export interface ContactTimePrior { mean: number; sigma: number }

export function fitFlight(obs: Observation[], camera: Camera, prior: ContactTimePrior, place: PlacePrior = AT_THE_BAT): Flight | null {
  if (obs.length < 4) return null
  const project = makeProjector(camera)
  const { right, up, forward } = cameraAxes(camera)
  const pxSigma = 0.8 * (camera.width / 1280) + 0.3

  // Linear start: ignoring drag, "this pixel's ray passes through the ball"
  // is linear in position and velocity.
  const rows: number[][] = []
  const zoneDepth = Math.max(0.5, project(place.mean).depth)
  const w = camera.focal / (zoneDepth * pxSigma)
  for (const o of obs) {
    const tau = o.t - prior.mean
    const a = (o.u - camera.width / 2) / camera.focal
    const b = -(o.v - camera.height / 2) / camera.focal
    for (const [axis, k] of [[right, a], [up, b]] as const) {
      const n: Vec3 = [axis[0] - k * forward[0], axis[1] - k * forward[1], axis[2] - k * forward[2]]
      const rhs = dot(n, camera.position) + n[2] * 0.5 * G * tau * tau
      rows.push([n[0], n[1], n[2], n[0] * tau, n[1] * tau, n[2] * tau, rhs].map((x) => x * w))
    }
  }
  for (let i = 0; i < 3; i++) {
    const pos = new Array<number>(7).fill(0)
    pos[i] = 1 / place.sigma[i]; pos[6] = place.mean[i] / place.sigma[i]
    const vel = new Array<number>(7).fill(0)
    vel[3 + i] = 1 / 40
    rows.push(pos, vel)
  }
  const linear = solveLeastSquares(rows)
  if (!linear) return null

  const residuals = (p: number[]) => {
    const p0: Vec3 = [p[0], p[1], p[2]], v0: Vec3 = [p[3], p[4], p[5]]
    const out: number[] = []
    for (const o of obs) {
      const q = project(ballistic(p0, v0, o.t - p[6]))
      const expected = (camera.focal * BALL_RADIUS) / Math.max(q.depth, 0.05)
      out.push((q.u - o.u) / pxSigma, (q.v - o.v) / pxSigma)
      out.push((o.radius - expected) / (0.25 * expected + 0.7))
    }
    for (let i = 0; i < 3; i++) out.push((p[i] - place.mean[i]) / place.sigma[i])
    out.push((p[6] - prior.mean) / prior.sigma)
    return out
  }
  const fit = levenbergMarquardt(residuals, [...linear, prior.mean], [1e-4, 1e-4, 1e-4, 1e-3, 1e-3, 1e-3, 1e-5], 25)
  if (!Number.isFinite(fit.cost)) return null

  const [x, y, z, vx, vy, vz, t0] = fit.params
  let sq = 0
  const ratios: number[] = []
  for (const o of obs) {
    const q = project(ballistic([x, y, z], [vx, vy, vz], o.t - t0))
    if (q.depth < 0.2) return null
    sq += (q.u - o.u) ** 2 + (q.v - o.v) ** 2
    ratios.push((o.radius * q.depth) / (camera.focal * BALL_RADIUS))
  }
  ratios.sort((a, b) => a - b)
  const far = [obs[0], obs[obs.length - 1]]
    .map((o) => ballistic([x, y, z], [vx, vy, vz], o.t - t0))
    .map((p) => Math.hypot(p[0] - x, p[1] - y, p[2] - z))
  const horizontal = Math.hypot(vx, vy)
  return {
    contactTime: t0,
    contact: [x, y, z],
    velocity: [vx, vy, vz],
    speedKmh: Math.hypot(horizontal, vz) * 3.6,
    angleDeg: (Math.atan2(vx, vy) * 180) / Math.PI,
    elevationDeg: (Math.atan2(vz, horizontal) * 180) / Math.PI,
    rmsPx: Math.sqrt(sq / obs.length),
    misfit: fit.cost / obs.length,
    sizeRatio: ratios[ratios.length >> 1],
    used: obs.length,
    travelled: Math.max(...far),
  }
}
