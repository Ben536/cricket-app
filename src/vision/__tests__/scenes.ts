import { expect, it } from 'vitest'
import type { Placement } from '../camera'
import { ShotDetector, type ShotEvent } from '../shot'
import { calibrationFor, cameraAt, render, type Scene } from './synthetic'

export function watch(placement: Placement, scene: Omit<Scene, 'camera'>, colour: 'red' | 'white' = 'red'): ShotEvent[] {
  const camera = cameraAt(placement)
  const detector = new ShotDetector(calibrationFor(camera, placement), colour)
  const events: ShotEvent[] = []
  for (const frame of render({ camera, ...scene })) events.push(...detector.pushFrame(frame))
  const last = detector.flush(1)
  return last ? [...events, last] : events
}

/** Pixels in, one correct shot out. */
export function itMeasures(placement: Placement, shot: NonNullable<Scene['shot']>, extra: Partial<Scene> = {}, colour: 'red' | 'white' = 'red') {
  it(`${shot.speed} km/h at ${shot.angle}°, up ${shot.elevation}° ${JSON.stringify(extra)}`, () => {
    const events = watch(placement, { shot, delivery: true, ...extra }, colour)
    expect(events.map((e) => e.kind)).toEqual(['shot'])
    const [e] = events
    expect(Math.abs(e.speedKmh / shot.speed - 1)).toBeLessThan(0.12)
    expect(Math.abs(e.angleDeg - shot.angle)).toBeLessThan(5)
    expect(Math.abs(e.elevationDeg - shot.elevation)).toBeLessThan(3)
    expect(e.confident).toBe(extra.delivery !== false)
  }, 30_000)
}
