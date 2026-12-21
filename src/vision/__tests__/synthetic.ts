/**
 * A fake nets session: textured ground, a moving batter with a swinging bat,
 * a motion-blurred ball and sensor noise, rendered to RGBA frames.
 */
import { calibrate, landmarkWorld, LANDMARKS, makeProjector, type Calibration, type Camera, type Pixel, type Placement, type Vec3 } from '../camera'
import { ballistic, BALL_RADIUS } from '../flight'
import type { Frame } from '../detect'
import { mulberry32 } from '../../gameEngine'

export const W = 1280
export const H = 720

export function cameraAt(placement: Placement): Camera {
  const position: Vec3 = placement === 'behind-batter' ? [0.6, -5, 2.2] : [1.5, 16, 2]
  const aim: Vec3 = placement === 'behind-batter' ? [0, 3, 0.7] : [0, 1, 0.8]
  const d = [aim[0] - position[0], aim[1] - position[1], aim[2] - position[2]]
  return {
    position, yaw: Math.atan2(d[0], d[1]), pitch: Math.atan2(d[2], Math.hypot(d[0], d[1])),
    roll: 0.015, focal: 1030, width: W, height: H,
  }
}

export function calibrationFor(camera: Camera, placement: Placement, seed = 3): Calibration {
  const rand = mulberry32(seed)
  const project = makeProjector(camera)
  const taps: Record<string, Pixel> = {}
  for (const l of LANDMARKS) {
    const q = project(landmarkWorld(l, placement))
    if (q.depth > 0.3 && q.u > 0 && q.u < W && q.v > 0 && q.v < H) {
      taps[l.id] = { u: q.u + (rand() - 0.5) * 3, v: q.v + (rand() - 0.5) * 3 }
    }
  }
  const result = calibrate(taps, placement, W, H)
  if (!result.ok) throw new Error(result.reason)
  return result.calibration
}

export interface Scene {
  camera: Camera
  /** Exit speed km/h, engine angle, elevation. null = the batter leaves it. */
  shot: { speed: number; angle: number; elevation: number } | null
  /** Bowl a delivery first? */
  delivery: boolean
  fps?: number
  shutter?: number          // seconds of motion blur
  noise?: number            // +/- grey levels
  ball?: Vec3
  seed?: number
}

const CONTACT: Vec3 = [0.15, 1.5, 0.75]
const CONTACT_T = 0.45

function ballAt(s: Scene, t: number): Vec3 | null {
  const tau = t - CONTACT_T
  const arriving: Vec3 = [0.3, -25, -1]
  if (tau < 0 || !s.shot) {
    if (!s.delivery) return null
    const p = ballistic(CONTACT, arriving, tau)
    if (p[1] > 15 || p[1] < -4) return null
    return [p[0], p[1], Math.abs(p[2] - BALL_RADIUS) + BALL_RADIUS]
  }
  const v = s.shot.speed / 3.6, el = (s.shot.elevation * Math.PI) / 180, az = (s.shot.angle * Math.PI) / 180
  const p = ballistic(CONTACT, [v * Math.cos(el) * Math.sin(az), v * Math.cos(el) * Math.cos(az), v * Math.sin(el)], tau)
  if (p[2] < BALL_RADIUS || Math.abs(p[0]) > 5) return null
  return p
}

export function* render(s: Scene, duration = 1.0): Generator<Frame> {
  const { fps = 60, shutter = 1 / 500, noise = 5, ball = [150, 30, 35], seed = 1 } = s
  const rand = mulberry32(seed)
  const project = makeProjector(s.camera)
  const bg = new Uint8ClampedArray(W * H * 4)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = (y * W + x) * 4, tex = ((x * 7 + y * 13) % 17) + 20 * Math.sin(x / 37) * Math.cos(y / 23)
    const sky = y < 200
    bg[p] = (sky ? 150 : 95) + tex; bg[p + 1] = (sky ? 160 : 130) + tex; bg[p + 2] = (sky ? 170 : 80) + tex; bg[p + 3] = 255
  }
  const noiseTable = Float32Array.from({ length: 65536 }, () => (rand() + rand() - 1) * noise)

  for (let i = 0; i < duration * fps; i++) {
    const t = i / fps
    const d = bg.slice()
    const disc = (c: Pixel, r: number, colour: Vec3, alpha: number) => {
      for (let y = Math.max(0, Math.floor(c.v - r - 1)); y <= Math.min(H - 1, c.v + r + 1); y++)
        for (let x = Math.max(0, Math.floor(c.u - r - 1)); x <= Math.min(W - 1, c.u + r + 1); x++) {
          const cover = Math.min(1, Math.max(0, r + 0.5 - Math.hypot(x + 0.5 - c.u, y + 0.5 - c.v))) * alpha
          if (cover <= 0) continue
          const p = (y * W + x) * 4
          for (let k = 0; k < 3; k++) d[p + k] = d[p + k] + (colour[k] - d[p + k]) * cover
        }
    }
    const limb = (a: Vec3, b: Vec3, r: number, colour: Vec3) => {
      for (let k = 0; k <= 14; k++) {
        const q = project([a[0] + ((b[0] - a[0]) * k) / 14, a[1] + ((b[1] - a[1]) * k) / 14, a[2] + ((b[2] - a[2]) * k) / 14])
        if (q.depth > 0.3) disc(q, (s.camera.focal * r) / q.depth, colour, 1)
      }
    }
    // Batter on the leg side of the ball: sways, strides, swings through contact
    const sway = 0.06 * Math.sin(t * 5), swing = -1.4 + 3.2 / (1 + Math.exp(-(t - CONTACT_T) * 22))
    limb([-0.45 + sway, 1.0, 0.1], [-0.4 + sway, 1.0, 0.9], 0.09, [225, 225, 220])
    limb([-0.4 + sway, 1.0, 0.9], [-0.35 + sway, 1.05, 1.45], 0.17, [40, 50, 110])
    limb([-0.33 + sway, 1.1, 1.7], [-0.33 + sway, 1.1, 1.72], 0.12, [20, 30, 90])
    const hands: Vec3 = [-0.1 + sway, 1.25, 1.05]
    limb([-0.35 + sway, 1.05, 1.4], hands, 0.05, [200, 160, 130])
    if (s.shot) limb(hands, [hands[0] + 0.1, hands[1] + 0.85 * Math.sin(swing), hands[2] - 0.85 * Math.cos(swing)], 0.05, [200, 170, 110])

    const blur = 9
    for (let k = 0; k < blur; k++) {
      const p = ballAt(s, t + ((k / (blur - 1)) - 0.5) * shutter)
      if (!p) continue
      const q = project(p)
      // each sample covers 1/blur of the exposure; 1-(1-a)^n ~ full where they overlap
      if (q.depth > 0.4) disc(q, (s.camera.focal * BALL_RADIUS) / q.depth, ball, 0.3)
    }
    let o = (rand() * 65536) | 0
    for (let p = 0; p < d.length; p += 4) {
      const e = noiseTable[(o = (o + 40503) & 65535)]
      d[p] += e; d[p + 1] += noiseTable[(o + 7919) & 65535]; d[p + 2] += e
    }
    yield { t, data: d }
  }
}
