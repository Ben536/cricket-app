/**
 * Turns frames into cricket: watches for a ball LEAVING the batter, fits its
 * flight, and says how sure it is.
 *
 *   outbound path that starts where and when a delivery ended -> 'shot', confident
 *   outbound path alone                      -> 'shot', needs confirming
 *   outbound continues the delivery's line   -> 'unplayed' (left or missed)
 */
import { makeProjector, PITCH, type Calibration, type Pixel, type Vec3 } from './camera'
import { BlobDetector, type BallColour, type Blob, type Frame } from './detect'
import { BALL_RADIUS, ballistic, fitFlight, MID_PITCH, type Flight, type Observation } from './flight'
import { splitAtKinks, Tracker, type Track, type TrackPoint } from './track'

export interface ShotEvent {
  kind: 'shot' | 'unplayed'
  t: number
  speedKmh: number
  angleDeg: number
  elevationDeg: number
  /** Ball speed arriving at the bat, if the delivery was tracked */
  deliveryKmh: number | null
  confident: boolean
  path: Pixel[]
}

const MIN_SHOT_KMH = 15
const MAX_SHOT_KMH = 200
const MIN_TRAVEL = 1.0         // metres: a hand or bat does not fly this far
const DECIDE_AFTER = 0.12      // seconds after a path ends
const MAX_WAIT = 0.6           // never hold a decision longer than this
const COOLDOWN = 2
const HISTORY = 1.5
const DELIVERY_WINDOW = 0.2
const REBOUND_WINDOW = 1.2     // a ball can still be dropping off the net this long after
const MEET_GAP = 0.09          // seconds the ball may be hidden by the bat
const NEAR_TIE = 0.6           // misfit per point
const CLEAN = 1                // misfit per point of a delivery worth trusting
const MEET_PX = 45             // at 1280 wide: how far apart the two paths may be at contact

/** Radius limits for a ball anywhere from just in front of the lens to the far end. */
export function ballRadiusRange(cal: Calibration): { min: number; max: number } {
  const project = makeProjector(cal.camera)
  const at = (p: Vec3) => (cal.camera.focal * BALL_RADIUS) / Math.max(1, project(p).depth)
  const bat = at([0, 1.2, 0.7])
  return { min: Math.max(1.2, Math.min(bat, at([0, PITCH.length, 1.5])) * 0.8), max: bat * 2.2 }
}

interface Fitted { flight: Flight; points: TrackPoint[] }
interface Candidate extends Fitted { delivery: Fitted | null; meets: boolean }

const REACH_X = 1.6, REACH_FRONT = 3.4, REACH_BACK = -0.5, REACH_UP = 2.3

export class ShotDetector {
  readonly blobs: BlobDetector
  private tracker: Tracker
  private cal: Calibration
  private tolerance: number
  private zone: { u0: number; u1: number; v0: number; v1: number }
  private finished: Track[] = []
  private pending: { track: Track; since: number }[] = []
  private quietUntil = -Infinity
  /** Latest judged frame, for the on-screen overlay */
  latest: Blob[] = []

  constructor(cal: Calibration, colour: BallColour) {
    this.cal = cal
    const { width, height } = cal.camera
    const r = ballRadiusRange(cal)
    this.blobs = new BlobDetector({ width, height, colour, minRadius: r.min, maxRadius: r.max })
    this.tracker = new Tracker(width)
    this.tolerance = 2 * (width / 1280) + 0.6

    const project = makeProjector(cal.camera)
    const z = { u0: Infinity, u1: -Infinity, v0: Infinity, v1: -Infinity }
    for (const x of [-REACH_X, REACH_X]) for (const y of [REACH_BACK, REACH_FRONT]) for (const h of [0, REACH_UP]) {
      const q = project([x, y, h])
      z.u0 = Math.min(z.u0, q.u); z.u1 = Math.max(z.u1, q.u)
      z.v0 = Math.min(z.v0, q.v); z.v1 = Math.max(z.v1, q.v)
    }
    this.zone = z
  }

  pushFrame(frame: Frame): ShotEvent[] {
    const events: ShotEvent[] = []
    for (const { t, blobs } of this.blobs.push(frame)) {
      this.latest = blobs
      const e = this.pushBlobs(t, blobs)
      if (e) events.push(e)
    }
    return events
  }

  pushBlobs(t: number, blobs: Blob[]): ShotEvent | null {
    for (const track of this.tracker.push(t, blobs).flatMap(splitAtKinks)) {
      this.finished.push(track)
      if (this.startsAtBatter(track)) this.pending.push({ track, since: t })
    }
    this.finished = this.finished.filter((k) => t - k.points[k.points.length - 1].t < HISTORY)
    if (this.pending.length === 0 || t - this.pending[0].since < DECIDE_AFTER) return null
    // The bat's path often ends before the ball's: let rivals finish first
    // (and if this path was the delivery, the shot starts as it ends)
    const last = Math.min(...this.pending.map((p) => p.track.points[p.track.points.length - 1].t))
    const rival = this.tracker.live.some((k) => this.startsAtBatter(k) && k.points[0].t < last + MEET_GAP)
    if (rival && t - this.pending[0].since < MAX_WAIT) return null
    const candidates = this.pending.map((p) => p.track)
    this.pending = []
    if (t < this.quietUntil) return null
    const event = this.decide(candidates)
    if (event) this.quietUntil = t + COOLDOWN
    return event
  }

  /** The video ended: judge whatever is still in flight. */
  flush(t: number): ShotEvent | null {
    const live = this.tracker.live.flatMap(splitAtKinks)
    const candidates = [...this.pending.map((p) => p.track), ...live.filter((k) => this.startsAtBatter(k))]
    this.finished.push(...live)
    this.pending = []
    return t < this.quietUntil ? null : this.decide(candidates)
  }

  private inZone(p: Pixel): boolean {
    const z = this.zone
    return p.u >= z.u0 && p.u <= z.u1 && p.v >= z.v0 && p.v <= z.v1
  }

  private startsAtBatter(track: Track): boolean {
    return this.inZone(track.points[0])
  }

  private decide(candidates: Track[]): ShotEvent | null {
    let best: Candidate | null = null, bestScore = -Infinity
    for (const track of candidates) {
      const fitted = this.fitOutbound(track)
      if (!fitted) continue
      const c = this.join(fitted)
      if (!c) continue
      // A ball dropping off the netting also flies cleanly, often for longer,
      // but only the real shot starts where the delivery ended
      const score = c.points.length - 3 * c.flight.rmsPx + (c.meets ? 100 : 0)
      if (score > bestScore) { best = c; bestScore = score }
    }
    if (!best) return null

    const { flight, delivery } = best
    if (delivery) {
      const a = delivery.flight.velocity, b = flight.velocity
      const cos = (a[0] * b[0] + a[1] * b[1]) / (Math.hypot(a[0], a[1]) * Math.hypot(b[0], b[1]))
      if (cos > Math.cos((12 * Math.PI) / 180)) return this.event('unplayed', best)
    }
    return this.event('shot', best)
  }

  /**
   * Pair a shot with the delivery whose path meets it at the bat. Returns null
   * for a ball that a clean delivery proves cannot be the shot: a rebound.
   */
  private join(shot: Fitted): Candidate | null {
    const project = makeProjector(this.cal.camera), scale = this.cal.camera.width / 1280
    const firstOut = shot.points[0].t
    let best: Candidate | null = null, bestApart = Infinity, clean = false
    const deliveries = this.findDeliveries(shot)
    const endOf = (f: Fitted) => f.points[f.points.length - 1].t
    const isTrusted = (f: Fitted) => f.flight.misfit < CLEAN && f.flight.velocity[1] < -8
    // The first clean arrival is the delivery; one much later is a rebound too
    const arrived = Math.min(...deliveries.filter(isTrusted).map(endOf))
    for (const delivery of deliveries) {
      // Contact lies between last sighting arriving and first sighting leaving
      const lastIn = endOf(delivery), trusted = isTrusted(delivery)
      clean ||= trusted
      if (firstOut - lastIn > DELIVERY_WINDOW || lastIn - arrived > 0.35) continue
      const refit = fitFlight(shot.points.map(toObs), this.cal.camera, {
        mean: (lastIn + firstOut) / 2, sigma: Math.max(0.004, (firstOut - lastIn) / 3.5),
      })
      const flight = refit && this.plausible(refit) ? refit : shot.flight, d = delivery.flight
      const inAt = project(ballistic(d.contact, d.velocity, flight.contactTime - d.contactTime)), outAt = project(flight.contact)
      const apart = Math.hypot(inAt.u - outAt.u, inAt.v - outAt.v) / scale
      const meets = trusted && firstOut - lastIn <= MEET_GAP && apart <= MEET_PX
      if (best && (best.meets && !meets || best.meets === meets && apart >= bestApart)) continue
      best = { flight, points: shot.points, delivery, meets }; bestApart = apart
    }
    if (!best) return clean ? null : { ...shot, delivery: null, meets: false }
    return clean && bestApart > 3 * MEET_PX ? null : best
  }

  private event(kind: ShotEvent['kind'], { flight: f, delivery, meets, points }: Candidate): ShotEvent {
    return {
      kind,
      t: f.contactTime,
      speedKmh: f.speedKmh,
      angleDeg: f.angleDeg,
      elevationDeg: f.elevationDeg,
      deliveryKmh: delivery?.flight.speedKmh ?? null,
      confident: meets && points.length >= 5,
      path: points.map((p) => ({ u: p.u, v: p.v })),
    }
  }

  private plausible(f: Flight): boolean {
    const [x, y, z] = f.contact
    return (
      f.speedKmh >= MIN_SHOT_KMH && f.speedKmh <= MAX_SHOT_KMH &&
      f.rmsPx <= this.tolerance &&
      f.sizeRatio > 0.55 && f.sizeRatio < 1.7 &&
      f.travelled >= MIN_TRAVEL &&
      Math.abs(x) < REACH_X && y > REACH_BACK && y < REACH_FRONT && z > -0.2 && z < REACH_UP
    )
  }

  /**
   * Fit the longest clean start of the path. A ball that bounces or hits the
   * net stops obeying free flight, so later points are dropped until it fits.
   */
  private fitOutbound(track: Track): Fitted | null {
    const pts = track.points
    const frame = (pts[pts.length - 1].t - pts[0].t) / (pts.length - 1)
    const prior = { mean: pts[0].t - 1.5 * frame, sigma: 0.015 }
    for (let n = Math.min(pts.length, 40); n >= 5; n = n > 12 ? Math.floor(n * 0.8) : n - 1) {
      const points = pts.slice(0, n)
      const flight = fitFlight(points.map(toObs), this.cal.camera, prior)
      if (flight && this.plausible(flight)) {
        return this.looksLikeDelivery(points, flight) ? null : { flight, points }
      }
    }
    return null
  }

  /**
   * Seen from behind the stumps, a ball anywhere down the pitch overlaps the
   * batter in the picture, so an ARRIVING ball also "starts at the batter".
   * Explain the path both ways and believe the better explanation.
   */
  private looksLikeDelivery(points: TrackPoint[], asShot: Flight): boolean {
    const obs = points.map(toObs)
    const end = points[points.length - 1]
    // From behind the batter a ball coming down the picture is nearly always
    // arriving, and both stories can fit a short path: a near tie is a delivery
    const straightDown = this.cal.camera.position[1] < 0 && Math.abs(asShot.angleDeg) < 15 && end.v - points[0].v > 4
    const arriving = [
      this.inZone(end) && (straightDown || asShot.velocity[1] < 0) ? fitFlight(obs, this.cal.camera, { mean: end.t + 0.02, sigma: 0.03 }) : null,
      fitFlight(obs, this.cal.camera, { mean: points[0].t, sigma: 0.001 }, MID_PITCH),
    ]
    // Nobody hits it hard, dead straight AND steeply into the ground
    const slack = !straightDown ? 0 : asShot.elevationDeg < -12 ? 4 * NEAR_TIE : NEAR_TIE
    return arriving.some((f) => f !== null && f.velocity[1] < -5 && f.contact[1] > -0.5 && f.misfit < asShot.misfit + slack)
  }

  /**
   * Every path that arrives at the batter just before the shot leaves. The
   * ball's shadow arrives too, so the caller picks the one that meets the shot.
   */
  private findDeliveries(shot: Fitted): Fitted[] {
    const start = shot.points[0].t
    const found: Fitted[] = []
    for (const track of this.finished) {
      const pts = track.points.filter((p) => p.t <= start)
      if (pts.length < 5) continue
      const end = pts[pts.length - 1]
      if (start - end.t > REBOUND_WINDOW || !this.inZone(end)) continue
      let pick: Fitted | null = null
      for (const n of [pts.length, 12, 8, 5]) {
        if (n > pts.length) continue
        const points = pts.slice(-n)
        const flight = fitFlight(points.map(toObs), this.cal.camera, { mean: end.t + 0.01, sigma: 0.02 })
        if (flight && this.plausible(flight) && flight.velocity[1] < -3 && (!pick || flight.misfit < pick.flight.misfit)) pick = { flight, points }
        if (pick && pick.flight.misfit < CLEAN) break
      }
      if (pick) found.push(pick)
    }
    return found
  }
}

const toObs = (p: TrackPoint): Observation => ({ t: p.t, u: p.u, v: p.v, radius: p.radius })
