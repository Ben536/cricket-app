/**
 * How accurate can the camera maths be? Monte Carlo over random shots with
 * imperfect calibration taps and noisy ball positions. This measures the
 * GEOMETRY only (it assumes the ball was found); src/vision/__tests__ covers
 * finding it in pixels.
 *
 *   npx tsx tools/accuracy.ts
 */
import { calibrate, landmarkWorld, LANDMARKS, makeProjector, type Camera, type Pixel, type Placement, type Vec3 } from '../src/vision/camera'
import { ballistic, BALL_RADIUS, fitFlight, type Observation } from '../src/vision/flight'
import { mulberry32 } from '../src/gameEngine'

const rand = mulberry32(7)
const gauss = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand())
const between = (a: number, b: number) => a + (b - a) * rand()
const W = 1280, H = 720

interface Setup { name: string; placement: Placement; position: Vec3; aim: Vec3; points: RegExp }
const setups: Setup[] = []
const add = (name: string, placement: Placement, position: Vec3, aim: Vec3, points = /./) => setups.push({ name, placement, position, aim, points })
add('behind 3m, 1.5 high, centre', 'behind-batter', [0, -3, 1.5], [0, 3, 0.7])
add('behind 5m, 1.5 high, centre', 'behind-batter', [0, -5, 1.5], [0, 3, 0.7])
add('behind 5m, 2.5 high, centre', 'behind-batter', [0, -5, 2.5], [0, 3, 0.7])
add('behind 5m, 2.5 high, 1.5 off', 'behind-batter', [1.5, -5, 2.5], [0, 3, 0.7])
add('behind 8m, 2.5 high, centre', 'behind-batter', [0, -8, 2.5], [0, 3, 0.7])
add('behind 5m, stumps+creases only', 'behind-batter', [0, -5, 2.5], [0, 3, 0.7], /bat|crease/)
add('behind 5m, both stumps only', 'behind-batter', [0, -5, 2.5], [0, 3, 0.7], /bat|bowl/)
add('bowler end 10m, 2 high', 'bowlers-end', [1.5, 10, 2], [0, 1, 0.8], /bat|crease/)
add('bowler end 16m, 2 high', 'bowlers-end', [1.5, 16, 2], [0, 1, 0.8], /bat|crease/)
add('bowler end 22m, 2 high', 'bowlers-end', [1.5, 22.5, 2], [0, 1, 0.8])

const med = (a: number[], q = 0.5) => a.length ? [...a].sort((x, y) => x - y)[Math.floor(q * (a.length - 1))] : NaN
const fps = Number(process.argv[2] ?? 60)
console.log(`fps=${fps}   errors: median (90th pct)`)
for (const s of setups) {
  const d: Vec3 = [s.aim[0] - s.position[0], s.aim[1] - s.position[1], s.aim[2] - s.position[2]]
  const truth: Camera = { position: s.position, yaw: Math.atan2(d[0], d[1]), pitch: Math.atan2(d[2], Math.hypot(d[0], d[1])), roll: 0.02, focal: 1000 * between(0.95, 1.1), width: W, height: H }
  const project = makeProjector(truth)
  const e = { speed: [] as number[], angle: [] as number[], elev: [] as number[] }
  let failed = 0
  const N = 300
  for (let k = 0; k < N; k++) {
    const taps: Record<string, Pixel> = {}
    for (const l of LANDMARKS) {
      if (!s.points.test(l.id)) continue
      const q = project(landmarkWorld(l, s.placement))
      if (q.depth > 0.3 && q.u > 0 && q.u < W && q.v > 0 && q.v < H) taps[l.id] = { u: q.u + gauss() * 1.5, v: q.v + gauss() * 1.5 }
    }
    const c = calibrate(taps, s.placement, W, H)
    if (!c.ok) { failed++; continue }
    const p0: Vec3 = [gauss() * 0.35, 1.3 + gauss() * 0.45, Math.max(0.1, 0.7 + gauss() * 0.3)]
    const speed = between(50, 130) / 3.6, az = (between(-100, 100) * Math.PI) / 180, el = (between(-4, 35) * Math.PI) / 180
    const v0: Vec3 = [speed * Math.cos(el) * Math.sin(az), speed * Math.cos(el) * Math.cos(az), speed * Math.sin(el)]
    const obs: Observation[] = []
    const phase = rand() / fps
    for (let i = 1; i < 0.4 * fps; i++) {
      const t = phase + i / fps
      const p = ballistic(p0, v0, t)
      const q = project(p)
      const r = (truth.focal * BALL_RADIUS) / q.depth
      if (p[2] < BALL_RADIUS || Math.abs(p[0]) > 6 || q.depth < 0.5 || r < 1.3) break
      if (q.u < 0 || q.u > W || q.v < 0 || q.v > H) break
      obs.push({ t, u: q.u + gauss() * 0.7, v: q.v + gauss() * 0.7, radius: r * (1 + gauss() * 0.15) })
    }
    if (obs.length < 5) continue
    const f = fitFlight(obs, c.calibration.camera, { mean: obs[0].t - 1.5 / fps, sigma: 0.012 })
    if (!f) { failed++; continue }
    e.speed.push(Math.abs(f.speedKmh / (speed * 3.6) - 1) * 100)
    e.angle.push(Math.abs(((f.angleDeg - (az * 180) / Math.PI + 540) % 360) - 180))
    e.elev.push(Math.abs(f.elevationDeg - (el * 180) / Math.PI))
  }
  const c = (a: number[], u: string) => `${med(a).toFixed(1)}${u} (${med(a, 0.9).toFixed(1)})`.padEnd(15)
  console.log(s.name.padEnd(33), 'speed', c(e.speed, '%'), 'angle', c(e.angle, '°'), 'elev', c(e.elev, '°'), `measurable ${Math.round((100 * e.speed.length) / N)}%  failed ${failed}`)
}
