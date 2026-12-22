import { describe, expect, it } from 'vitest'
import { calibrate, landmarkWorld, LANDMARKS, makeProjector, scaleCamera, type Pixel } from '../camera'
import { ballistic, BALL_RADIUS, fitFlight } from '../flight'
import { parseSetup, DEFAULT_SETUP } from '../store'
import { processingSize } from '../session'
import { calibrationFor, cameraAt, H, W } from './synthetic'

const perfectTaps = (placement: 'behind-batter' | 'bowlers-end') => {
  const project = makeProjector(cameraAt(placement))
  const taps: Record<string, Pixel> = {}
  for (const l of LANDMARKS) {
    const q = project(landmarkWorld(l, placement))
    if (q.depth > 0.3) taps[l.id] = { u: q.u, v: q.v }
  }
  return taps
}

describe('calibration', () => {
  it.each(['behind-batter', 'bowlers-end'] as const)('recovers the phone position from imperfect taps: %s', (placement) => {
    const truth = cameraAt(placement)
    const { camera, rmsPx } = calibrationFor(truth, placement)
    expect(rmsPx).toBeLessThan(2.5)
    truth.position.forEach((p, i) => expect(Math.abs(camera.position[i] - p)).toBeLessThan(0.6))
  })

  it('refuses taps with left and right swapped', () => {
    const t = perfectTaps('behind-batter')
    const swapped = Object.fromEntries(Object.entries(t).map(([id, p]) => [id.endsWith('l') ? id.replace(/l$/, 'r') : id.replace(/r$/, 'l'), p]))
    expect(calibrate(swapped, 'behind-batter', W, H).ok).toBe(false)
  })

  it('needs something beyond the stumps to judge distance', () => {
    const only = Object.fromEntries(Object.entries(perfectTaps('behind-batter')).filter(([id]) => id.startsWith('bat')))
    expect(calibrate(only, 'behind-batter', W, H).ok).toBe(false)
  })

  it('scales to another resolution of the same view', () => {
    const c = cameraAt('behind-batter')
    const a = makeProjector(c)([0.3, 4, 1]), b = makeProjector(scaleCamera(c, W / 2, H / 2))([0.3, 4, 1])
    expect(b.u).toBeCloseTo(a.u / 2)
    expect(b.v).toBeCloseTo(a.v / 2)
  })
})

describe('flight', () => {
  it('uses the engine angle convention: positive = batter\'s right facing the bowler', () => {
    const camera = cameraAt('behind-batter'), project = makeProjector(camera)
    const obs = Array.from({ length: 10 }, (_, i) => {
      const t = 0.02 + i / 60, q = project(ballistic([0, 1.3, 0.7], [15, 15, 3], t))
      return { t, u: q.u, v: q.v, radius: (camera.focal * BALL_RADIUS) / q.depth }
    })
    const f = fitFlight(obs, camera, { mean: 0, sigma: 0.01 })!
    expect(f.angleDeg).toBeCloseTo(45, 0)
    expect(f.speedKmh).toBeCloseTo(Math.hypot(15, 15, 3) * 3.6, -1)
    expect(f.rmsPx).toBeLessThan(0.5)
  })

  it('drag slows the ball and gravity drops it', () => {
    const p = ballistic([0, 0, 2], [0, 30, 0], 0.5)
    expect(p[1]).toBeGreaterThan(13)
    expect(p[1]).toBeLessThan(15)
    expect(p[2]).toBeLessThan(0.9)
  })
})

describe('stored setup', () => {
  it('round-trips a calibration and rejects a damaged one', () => {
    const good = { calibration: calibrationFor(cameraAt('behind-batter'), 'behind-batter'), colour: 'white', voice: false }
    expect(parseSetup(JSON.parse(JSON.stringify(good)))).toEqual(good)
    expect(parseSetup({ ...good, calibration: { camera: { focal: null } } }).calibration).toBeNull()
    expect(parseSetup('nonsense')).toEqual(DEFAULT_SETUP)
  })

  it('caps the processing size and keeps the shape', () => {
    expect(processingSize({ videoWidth: 1920, videoHeight: 1080 })).toEqual({ width: 1280, height: 720 })
    expect(processingSize({ videoWidth: 720, videoHeight: 1280 })).toEqual({ width: 720, height: 1280 })
  })
})
