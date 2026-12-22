/**
 * Balls recorded from the game in game/: what the detector saw, frame by
 * frame, for deliveries, shots, and balls dropping off the side netting.
 * Regenerate only if the detector changes.
 */
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { calibrate, landmarkWorld, LANDMARKS, makeProjector, type Camera, type Pixel } from '../camera'
import { ShotDetector, type ShotEvent } from '../shot'

interface Ball { truth: { s: number; a: number; e: number } | null; frames: [number, number[][]][] }
const balls: Ball[] = JSON.parse(readFileSync(new URL('./netsBalls.json', import.meta.url), 'utf8'))

const camera: Camera = { position: [0, -3, 2.2], yaw: 0, pitch: (-18 * Math.PI) / 180, roll: 0, focal: 360 / Math.tan((19.7 * Math.PI) / 180), width: 1280, height: 720 }

function read({ frames }: Ball): ShotEvent | null {
  const project = makeProjector(camera), taps: Record<string, Pixel> = {}
  LANDMARKS.forEach((l, i) => {
    const q = project(landmarkWorld(l, 'behind-batter'))
    if (q.v > 0 && q.v < 720) taps[l.id] = { u: q.u + Math.sin(i * 7), v: q.v + Math.cos(i * 5) }
  })
  const solved = calibrate(taps, 'behind-batter', 1280, 720)
  if (!solved.ok) throw new Error(solved.reason)
  const d = new ShotDetector(solved.calibration, 'red')
  let event: ShotEvent | null = null
  for (const [t, blobs] of frames) event ??= d.pushBlobs(t, blobs.map(([u, v, radius, elongation, area]) => ({ u, v, radius, elongation, area })))
  event ??= d.flush(frames[frames.length - 1][0])
  return event?.kind === 'shot' ? event : null
}

it('is never confidently wrong about a shot in netted lanes', () => {
  const wrong: string[] = []
  let right = 0, sure = 0
  for (const ball of balls) {
    const e = read(ball), { truth } = ball
    if (!e) continue
    const ok = truth !== null && Math.abs(((e.angleDeg - truth.a + 540) % 360) - 180) <= 12 && Math.abs(e.speedKmh / truth.s - 1) <= 0.25
    if (ok) right++
    if (ok && e.confident) sure++
    if (!ok && e.confident) wrong.push(`${JSON.stringify(truth)} read as ${e.speedKmh.toFixed(0)}/${e.angleDeg.toFixed(0)}/${e.elevationDeg.toFixed(0)}`)
  }
  expect(wrong).toEqual([])
  expect({ right, sure }).toMatchInlineSnapshot(`
    {
      "right": 49,
      "sure": 22,
    }
  `)
}, 60_000)
