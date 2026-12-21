/**
 * End-to-end check on rendered video: pixels in, shot out. Prints truth vs
 * measured. Args: <behind-batter|bowlers-end> [1/shutter] [fps]
 *   npx tsx tools/pipeline.ts behind-batter 500 60
 */
import { ShotDetector } from '../src/vision/shot'
import { calibrationFor, cameraAt, render, type Scene } from '../src/vision/__tests__/synthetic'
import type { Placement } from '../src/vision/camera'

const placement = (process.argv[2] ?? 'behind-batter') as Placement
const shutter = 1 / Number(process.argv[3] ?? 500), fps = Number(process.argv[4] ?? 60)
const camera = cameraAt(placement), cal = calibrationFor(camera, placement)
const shots: Array<Scene['shot']> = [
  { speed: 90, angle: 0, elevation: 8 }, { speed: 110, angle: 35, elevation: 5 }, { speed: 70, angle: -40, elevation: 25 },
  { speed: 95, angle: 85, elevation: 3 }, { speed: 80, angle: -90, elevation: 12 }, { speed: 60, angle: 140, elevation: 10 },
  { speed: 40, angle: 10, elevation: 2 }, null,
]
let ms = 0, frames = 0
for (const [i, shot] of shots.entries()) for (const delivery of [true, false]) {
  const det = new ShotDetector(cal, 'red')
  const events = []
  for (const f of render({ camera, shot, delivery, shutter, fps, seed: i + 1 })) {
    const t0 = performance.now()
    events.push(...det.pushFrame(f)); ms += performance.now() - t0; frames++
  }
  const last = det.flush(1); if (last) events.push(last)
  console.log(shot ? `${shot.speed}/${shot.angle}/${shot.elevation}` : 'none', delivery ? 'delivery' : 'no-delivery', '->',
    events.map((e) => `${e.kind}${e.confident ? '' : '?'} ${e.speedKmh.toFixed(0)}/${e.angleDeg.toFixed(1)}/${e.elevationDeg.toFixed(1)} n=${e.path.length} in=${e.deliveryKmh?.toFixed(0)}`).join(' | ') || '-')
}
console.log(`${(ms / frames).toFixed(1)}ms per frame`)
