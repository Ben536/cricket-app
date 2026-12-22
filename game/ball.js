/** Ball flight for the game. Metres and seconds, in the src/vision frame:
 *  origin at the batter's middle stump, +x = batter's right (off), +y = bowler, +z = up. */
const G = 9.81, DRAG = 0.0069, DT = 1 / 480, R = 0.036
export const CONTACT_Y = 1.5, NET_X = 1.83, RELEASE_Y = 18.4

/** Steps a flight and returns t -> position. `net` stops the ball at the side netting. */
export function fly(p, v, seconds, net = false, bounceKeep = 0.6) {
  let [x, y, z] = p, [vx, vy, vz] = v, caught = false, bounce = null
  const pts = [[x, y, z]]
  for (let i = 1; i <= seconds / DT; i++) {
    const s = DRAG * Math.hypot(vx, vy, vz)
    vx -= s * vx * DT; vy -= s * vy * DT; vz -= (s * vz + G) * DT
    x += vx * DT; y += vy * DT; z += vz * DT
    if (z < R && vz < 0) { z = R; vz *= -bounceKeep; vy *= 0.88; vx *= 0.88; bounce ??= [x, y]; if (vz < 0.3) vz = 0 }
    if (net && !caught && Math.abs(x) > NET_X && z < 3) { caught = true; vx *= -0.06; vy *= 0.12; vz *= 0.12 }
    pts.push([x, y, z])
  }
  const at = (t) => pts[Math.max(0, Math.min(pts.length - 1, Math.round(t / DT)))]
  return { at, bounce, when: (test) => { const i = pts.findIndex(test); return i < 0 ? null : i * DT } }
}

/** A delivery that pitches `length` metres from the stumps and passes them at x = `line`. */
export function bowl(rand) {
  const kmh = 80 + 35 * rand(), length = 2.6 + 5.2 * rand(), line = -0.22 + 0.6 * rand()
  const from = [0.35, RELEASE_Y, 2.05], vy = -kmh / 3.6
  let lo = -9, hi = 4, flight = null
  for (let i = 0; i < 24; i++) {
    const vz = (lo + hi) / 2
    flight = fly(from, [(line - from[0]) * 1.06 * -vy / RELEASE_Y, vy, vz], 1.5)
    if (flight.bounce && flight.bounce[1] > length) lo = vz; else hi = vz
  }
  const contact = flight.when((p) => p[1] <= CONTACT_Y), stumps = flight.when((p) => p[1] <= 0)
  const s = flight.at(stumps)
  return { kmh, length, line, flight, contact, hitsStumps: Math.abs(s[0]) < 0.15 && s[2] < 0.75 }
}

const AIM = { leg: -62, straight: 4, off: 58 }
export const SWING = 0.1 // seconds from pressing to the bat arriving

/** error: seconds the bat arrives after the ball (negative = early). null = missed. */
export function strike(delivery, direction, loft, error, rand) {
  const off = Math.abs(error)
  if (off > 0.13) return null
  const p = delivery.flight.at(delivery.contact)
  if (off > 0.085) { // edge
    const side = error > 0 ? 1 : -1
    return { quality: 'Edged', from: p, speed: 40 + 30 * rand(), angle: side * (135 + 35 * rand()), elevation: 4 + 14 * rand() }
  }
  let power = 1 - 0.45 * (off / 0.085)
  if ((direction === 'off' && p[0] < 0) || (direction === 'leg' && p[0] > 0.22)) power *= 0.78 // wrong side for that shot
  if (direction === 'straight' && delivery.length > 6.4) power *= 0.8 // too short to drive
  return {
    quality: off < 0.03 ? 'Middled' : error < 0 ? 'A bit early' : 'A bit late',
    from: p,
    speed: power * (100 + 22 * rand()),
    angle: AIM[direction] + error * 420 + 10 * (rand() - 0.5),
    elevation: loft ? 24 + 14 * rand() : -3 + 9 * rand(),
  }
}

export function flightOf(hit, net) {
  const v = hit.speed / 3.6, e = hit.elevation * Math.PI / 180, a = hit.angle * Math.PI / 180
  return fly(hit.from, [v * Math.cos(e) * Math.sin(a), v * Math.cos(e) * Math.cos(a), v * Math.sin(e)], 1.6, net, 0.5)
}
