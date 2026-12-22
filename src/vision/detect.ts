/**
 * Finds small, fast-moving blobs in a fixed camera's frames.
 *
 * Each frame is compared with one ~33ms EARLIER and one ~33ms LATER, keeping
 * the smaller of the two differences. Anything that is only in this place now
 * survives; the "ghost" a plain frame difference leaves where the object used
 * to be does not. Cost: results lag the camera by that gap.
 */
export type BallColour = 'any' | 'red' | 'pink' | 'white' | 'yellow'

export interface Blob {
  u: number
  v: number
  radius: number      // from the minor axis, so motion blur does not inflate it
  elongation: number
  area: number
}

export interface Frame { t: number; data: Uint8ClampedArray }

export interface DetectorOptions {
  width: number
  height: number
  colour: BallColour
  /** Plausible ball radius in pixels, from the calibration */
  minRadius: number
  maxRadius: number
}

const GAP_SECONDS = 0.033
const MAX_BLOBS = 40

export class BlobDetector {
  private frames: Frame[] = []
  /** Pixels that moved in the last judged frame (non-zero = moving) */
  readonly mask: Uint8Array
  private stack: Int32Array
  private seeds: Int32Array
  private threshold = 45
  private opts: DetectorOptions

  constructor(opts: DetectorOptions) {
    this.opts = opts
    this.mask = new Uint8Array(opts.width * opts.height)
    this.stack = new Int32Array(opts.width * opts.height)
    this.seeds = new Int32Array(opts.width * opts.height)
  }

  /** Feed a frame; returns every earlier frame that can now be judged. */
  push(frame: Frame): Array<{ t: number; blobs: Blob[] }> {
    const out: Array<{ t: number; blobs: Blob[] }> = []
    this.frames.push(frame)
    // Pending frames are judged once a frame GAP later exists
    while (this.pending < this.frames.length) {
      const mid = this.frames[this.pending]
      if (frame.t - mid.t < GAP_SECONDS - 0.004 || this.pending === this.frames.length - 1) break
      let before = this.pending - 1
      while (before > 0 && mid.t - this.frames[before].t < GAP_SECONDS - 0.004) before--
      if (before >= 0) out.push({ t: mid.t, blobs: this.analyse(this.frames[before].data, mid.data, frame.data) })
      this.pending++
    }
    // Drop frames no longer needed as a "before"
    while (this.pending > 1 && this.frames[this.pending - 1].t - this.frames[1].t > GAP_SECONDS + 0.02) {
      this.frames.shift()
      this.pending--
    }
    return out
  }
  private pending = 0

  private analyse(a: Uint8ClampedArray, b: Uint8ClampedArray, c: Uint8ClampedArray): Blob[] {
    const { width: W, height: H } = this.opts
    const mask = this.mask
    const n = W * H
    const T = this.threshold
    let noise = 0, sampled = 0, hits = 0
    // One 32-bit load per pixel instead of three byte loads; little-endian ABGR
    const A = new Uint32Array(a.buffer, a.byteOffset, n), B = new Uint32Array(b.buffer, b.byteOffset, n), C = new Uint32Array(c.buffer, c.byteOffset, n)
    const seeds = this.seeds
    mask.fill(0)
    for (let i = 0; i < n; i++) {
      const q = B[i]
      const r = q & 255, g = (q >> 8) & 255, l = (q >> 16) & 255
      const w = A[i]
      const d1 = Math.abs(r - (w & 255)) + Math.abs(g - ((w >> 8) & 255)) + Math.abs(l - ((w >> 16) & 255))
      if ((i & 255) === 0) { noise += d1 < 120 ? d1 : 120; sampled++ }
      if (d1 <= T) continue
      const z = C[i]
      if (Math.abs(r - (z & 255)) + Math.abs(g - ((z >> 8) & 255)) + Math.abs(l - ((z >> 16) & 255)) <= T) continue
      mask[i] = 1
      seeds[hits++] = i
    }
    // Follow the sensor noise (it soars indoors); smoothed so one frame of
    // big movement cannot blind the next.
    const wanted = Math.min(130, Math.max(36, 3.2 * (noise / sampled)))
    this.threshold += 0.1 * (wanted - this.threshold)

    const blobs: Blob[] = []
    for (let h = 0; h < hits; h++) if (mask[seeds[h]] === 1) {
      const blob = this.measure(seeds[h], a, b, c)
      if (blob) blobs.push(blob)
    }
    if (blobs.length > MAX_BLOBS) {
      // Too busy: keep the roundest, a ball is compact
      blobs.sort((p, q) => p.elongation - q.elongation)
      blobs.length = MAX_BLOBS
    }
    return blobs
  }

  /** Flood-fill one connected component and turn it into a Blob, or reject. */
  private measure(seed: number, a: Uint8ClampedArray, b: Uint8ClampedArray, c: Uint8ClampedArray): Blob | null {
    const { width: W, height: H, minRadius, maxRadius, colour } = this.opts
    const { mask, stack } = this
    let top = 0, area = 0
    let sw = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0
    let dr = 0, dg = 0, db = 0, br = 0, bg = 0, bb = 0
    stack[top++] = seed
    mask[seed] = 2
    while (top > 0) {
      const i = stack[--top]
      const x = i % W, y = (i / W) | 0, p = i * 4
      area++
      sw++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y
      const r0 = (a[p] + c[p]) / 2
      br += r0; dr += b[p] - r0
      const g0 = (a[p + 1] + c[p + 1]) / 2
      bg += g0; dg += b[p + 1] - g0
      const b0 = (a[p + 2] + c[p + 2]) / 2
      bb += b0; db += b[p + 2] - b0
      for (let oy = -1; oy <= 1; oy++) {
        const ny = y + oy
        if (ny < 0 || ny >= H) continue
        for (let ox = -1; ox <= 1; ox++) {
          const nx = x + ox
          if (nx < 0 || nx >= W) continue
          const j = ny * W + nx
          if (mask[j] === 1) { mask[j] = 2; stack[top++] = j }
        }
      }
    }
    if (area < 3) return null
    const u = sx / sw, v = sy / sw
    const cxx = sxx / sw - u * u + 1 / 12, cyy = syy / sw - v * v + 1 / 12, cxy = sxy / sw - u * v
    const mean = (cxx + cyy) / 2, diff = Math.sqrt(((cxx - cyy) / 2) ** 2 + cxy * cxy)
    const minor = Math.sqrt(Math.max(1 / 12, mean - diff)), major = Math.sqrt(mean + diff)
    const radius = 2 * minor
    if (radius < minRadius * 0.55 || radius > maxRadius * 1.5) return null
    if (major / minor > 9) return null
    // Fraction of the fitted ellipse that is filled; limbs and bats are ragged
    if (area < 0.5 * Math.PI * 4 * minor * major) return null
    if (!colourMatches(colour, [dr / area, dg / area, db / area], [br / area, bg / area, bb / area])) return null
    return { u: u + 0.5, v: v + 0.5, radius, elongation: major / minor, area }
  }
}

const REFERENCE: Record<Exclude<BallColour, 'any'>, [number, number, number]> = {
  red: [145, 35, 40],
  pink: [235, 90, 130],
  white: [235, 235, 225],
  yellow: [215, 220, 70],
}

/**
 * Tests the CHANGE a blob makes to the background, not its colour. A blurred
 * ball is a see-through mix, a * ball + (1 - a) * background, so the change is
 * a * (ball - background): its size varies with blur but its direction does
 * not. That is what separates a red ball from a bat crossing the same grass.
 */
export function colourMatches(
  colour: BallColour, change: readonly [number, number, number], background: readonly [number, number, number],
): boolean {
  if (colour === 'any') return true
  const ref = REFERENCE[colour]
  let d = 0, cc = 0, rr = 0
  for (let k = 0; k < 3; k++) {
    const want = ref[k] - background[k]
    d += change[k] * want; cc += change[k] * change[k]; rr += want * want
  }
  if (rr < 900) return true // ball is the colour of the background: no evidence either way
  return d > 0.7 * Math.sqrt(cc * rr)
}
