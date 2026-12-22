/**
 * Joins blobs into smooth paths. Several paths are kept alive at once and
 * may share blobs; the 3D fit, not this file, decides which one is the ball.
 */
import type { Blob } from './detect'

export interface TrackPoint extends Blob { t: number }
export interface Track { id: number; points: TrackPoint[]; done: boolean }

const MAX_GAP = 0.055          // seconds a path may go unseen
const MAX_SPEED = 9            // image widths per second
const MIN_POINTS = 5
const MAX_ACTIVE = 400

export class Tracker {
  private active: Track[] = []
  private previous: TrackPoint[] = []
  private nextId = 1
  private width: number

  constructor(width: number) {
    this.width = width
  }

  /** Paths long enough to matter that are still being followed. */
  get live(): Track[] {
    return this.active.filter((k) => k.points.length >= MIN_POINTS)
  }

  /** Feed one frame's blobs; returns the paths that have just ended. */
  push(t: number, blobs: Blob[]): Track[] {
    const points = blobs.map((b): TrackPoint => ({ ...b, t }))
    const linked = new Set<string>()
    const key = (a: TrackPoint, b: TrackPoint) => `${a.t}:${a.u}:${a.v}>${b.u}:${b.v}`
    const finished: Track[] = []
    const keep: Track[] = []

    // Longest first so an established path beats a coincidental new pair
    this.active.sort((a, b) => b.points.length - a.points.length)
    for (const track of this.active) {
      const next = this.extend(track, points, t)
      if (next) {
        const link = key(track.points[track.points.length - 1], next)
        if (linked.has(link)) continue // a longer path already took this step
        linked.add(link)
        track.points.push(next)
        keep.push(track)
      } else if (t - track.points[track.points.length - 1].t > (track.points.length > 3 ? MAX_GAP : 0.02)) {
        track.done = true
        if (track.points.length >= MIN_POINTS) finished.push(track)
      } else keep.push(track)
    }

    for (const a of this.previous) for (const b of points) {
      const dt = b.t - a.t
      const step = Math.hypot(b.u - a.u, b.v - a.v)
      if (dt <= 0 || dt > MAX_GAP) continue
      if (step < 1.2 || step > MAX_SPEED * this.width * dt) continue
      const ratio = a.radius / b.radius
      if (ratio < 0.5 || ratio > 2 || linked.has(key(a, b))) continue
      if (keep.length >= MAX_ACTIVE) break
      keep.push({ id: this.nextId++, points: [a, b], done: false })
    }
    this.active = keep
    this.previous = points
    return finished
  }

  private extend(track: Track, points: TrackPoint[], t: number): TrackPoint | null {
    const p = track.points
    const b = p[p.length - 1], a = p[Math.max(0, p.length - 3)]
    const dt = b.t - a.t, ahead = t - b.t
    const vu = (b.u - a.u) / dt, vv = (b.v - a.v) / dt
    const eu = b.u + vu * ahead, ev = b.v + vv * ahead
    const gate = 3 + 0.35 * Math.hypot(vu, vv) * ahead
    let best: TrackPoint | null = null, bestCost = 1
    for (const q of points) {
      const ratio = q.radius / b.radius
      if (ratio < 0.45 || ratio > 2.2) continue
      const cost = Math.hypot(q.u - eu, q.v - ev) / gate + 0.3 * Math.abs(Math.log(ratio))
      if (cost < bestCost) { best = q; bestCost = cost }
    }
    return best
  }
}

const CORNER_SPAN = 4

/**
 * A gently hit ball can leave so close to where it arrived that it is followed
 * straight through the bat, or through a bounce. Cut such a path where the
 * image velocity JUMPS, so that each piece is one free flight. (Perspective
 * bends and stretches a path too, but gradually.)
 */
export function splitAtKinks(track: Track): Track[] {
  const { points: p } = track
  let sharpest = 0.6, at = -1
  for (let k = MIN_POINTS; k <= p.length - MIN_POINTS; k++) {
    const a0 = p[k - CORNER_SPAN], a1 = p[k - 1], b0 = p[k], b1 = p[k + CORNER_SPAN - 1]
    const ta = a1.t - a0.t, tb = b1.t - b0.t
    const au = (a1.u - a0.u) / ta, av = (a1.v - a0.v) / ta
    const bu = (b1.u - b0.u) / tb, bv = (b1.v - b0.v) / tb
    const jump = Math.hypot(bu - au, bv - av)
    if (jump * ta < 5) continue // pixels over the span: below this it is jitter
    const turn = jump / Math.max(Math.hypot(au, av), Math.hypot(bu, bv))
    if (turn > sharpest) { sharpest = turn; at = k }
  }
  if (at < 0) return [track]
  return [
    ...splitAtKinks({ ...track, points: p.slice(0, at) }),
    ...splitAtKinks({ ...track, points: p.slice(at) }),
  ]
}
