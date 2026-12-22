import * as T from 'three'
import TrackerWorker from './worker.ts?worker&inline'
import { calibrate, landmarkWorld, LANDMARKS, makeProjector, PITCH } from '../src/vision/camera'
import { mulberry32 } from '../src/gameEngine'
import { bowl, fly, flightOf, NET_X, strike, SWING } from './ball.js'
import { fielders, play, PRESETS, toMap, words } from './score'

const $ = (id) => document.getElementById(id)
const W = 1280, H = 720, TICK = 1 / 120, RELEASE = 1.1, OVERS = 2, WICKETS = 3
const rand = mulberry32((Math.random() * 2 ** 32) >>> 0)

// ---- the phone: 2.2 m up, 3 m behind the stumps, tilted 18 degrees down
const phone = { position: [0, -3, 2.2], yaw: 0, pitch: -18 * Math.PI / 180, roll: 0, focal: H / 2 / Math.tan(19.7 * Math.PI / 180), width: W, height: H }
const project = makeProjector(phone)
// Calibrated the way a person would: taps on the stumps and creases, a pixel or so out
const taps = {}
for (const l of LANDMARKS) {
  const q = project(landmarkWorld(l, 'behind-batter'))
  if (q.u > 0 && q.u < W && q.v > 0 && q.v < H) taps[l.id] = { u: q.u + (rand() - 0.5) * 3, v: q.v + (rand() - 0.5) * 3 }
}
const solved = calibrate(taps, 'behind-batter', W, H)
if (!solved.ok) throw new Error(solved.reason)
const seen = makeProjector(solved.calibration.camera)

// ---- scene. three uses y up, so vision (x, y, z) -> (x, z, -y)
const renderer = new T.WebGLRenderer({ canvas: $('game'), antialias: true, preserveDrawingBuffer: true })
renderer.setSize(W, H, false)
const scene = new T.Scene(); scene.background = new T.Color('#c4dbe8')
const cam = new T.PerspectiveCamera(39.4, W / H, 0.1, 200)
const V = (p) => new T.Vector3(p[0], p[2], -p[1])
cam.position.copy(V(phone.position)); cam.rotation.x = phone.pitch
scene.add(new T.HemisphereLight('#ffffff', '#8fa088', 2.3))
const sun = new T.DirectionalLight('#fff4e0', 1.8); sun.position.set(6, 12, 4); scene.add(sun)
const mat = (c) => new T.MeshLambertMaterial({ color: c })
const add = (g, m, parent = scene) => { const x = new T.Mesh(g, m); parent.add(x); return x }
const flat = (w, l, c, x, y, z) => { const m = add(new T.PlaneGeometry(w, l), mat(c)); m.rotation.x = -Math.PI / 2; m.position.copy(V([x, y, z])); return m }
flat(300, 300, '#5f9150', 0, 60, -0.01); flat(3.05, 22.6, '#cdb98a', 0, 10.06, 0)
const white = mat('#ffffff'), wood = mat('#ead09a')
const bar = (w, d, x, y) => { const m = add(new T.BoxGeometry(w, 0.004, d), white); m.position.copy(V([x, y, 0.004])) }
const stumps = []
for (const [y, s] of [[0, 1], [PITCH.length, -1]]) {
  for (const x of [-0.095, 0, 0.095]) { const m = add(new T.CylinderGeometry(0.019, 0.019, 0.711, 12), wood); m.position.copy(V([x, y, 0.355])); if (y === 0) stumps.push(m) }
  bar(3.66, 0.05, 0, y + s * 1.22); bar(2.64, 0.05, 0, y); for (const x of [-1.32, 1.32]) bar(0.05, 1.22, x, y + s * 0.61)
}
const netting = new T.Group(); scene.add(netting)
{
  const pts = []
  for (const x of [-NET_X, NET_X]) {
    for (let y = -2; y <= 20; y += 0.5) pts.push(V([x, y, 0]), V([x, y, 3]))
    for (let z = 0; z <= 3; z += 0.5) pts.push(V([x, -2, z]), V([x, 20, z]))
    for (let y = 1; y <= 20; y += 6) { const m = add(new T.CylinderGeometry(0.03, 0.03, 3, 8), mat('#46514a'), netting); m.position.copy(V([x, y, 1.5])) }
  }
  netting.add(new T.LineSegments(new T.BufferGeometry().setFromPoints(pts), new T.LineBasicMaterial({ color: '#2f4a3a', transparent: true, opacity: 0.45 })))
}
const ball = add(new T.SphereGeometry(0.036, 20, 14), mat('#b3202c'))
const shade = add(new T.CircleGeometry(0.05, 16), new T.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0.3 })); shade.rotation.x = -Math.PI / 2

// ---- stick figures: limbs are cylinders re-posed every frame
function figure(kit, hat) {
  const g = new T.Group(); scene.add(g)
  const m = mat(kit), limbs = {}, up = new T.Vector3(0, 1, 0)
  const limb = (name, a, b, r = 0.038, material = m) => {
    limbs[name] ??= add(new T.CylinderGeometry(1, 1, 1, 10), material, g)
    const p = V(a), q = V(b), d = q.clone().sub(p), n = d.length(), l = limbs[name]
    l.scale.set(r, n, r); l.position.copy(p).addScaledVector(d, 0.5); l.quaternion.setFromUnitVectors(up, d.divideScalar(n))
  }
  const head = add(new T.SphereGeometry(0.17, 24, 18), mat('#e2b48f'), g), cap = add(new T.SphereGeometry(0.18, 24, 12, 0, 7, 0, 1.7), mat(hat), g)
  return { limb, head: (p) => { head.position.copy(V(p)); cap.position.copy(V(p)) }, g }
}
const batter = figure('#f7f7f2', '#1f3a68'), bowler = figure('#1f3a68', '#a81e2b')
const bat = add(new T.BoxGeometry(0.108, 0.58, 0.05), wood)
const ease = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t))
function poseBatter(t, swingAt, direction, loft) {
  const lift = ease((t - RELEASE + 0.25) / 0.35), s = swingAt === null ? 0 : ease((t - swingAt + 0.13) / 0.26)
  const step = 0.28 * s, x = -0.42, y = 1.0
  const hip = [x, y + step / 2, 0.88], neck = [x + 0.06 * s, y + 0.06 + step, 1.42]
  batter.limb('l1', [x, y - 0.22, 0.03], hip, 0.05); batter.limb('l2', [x + 0.03, y + 0.28 + step, 0.03], hip, 0.05)
  batter.limb('body', hip, neck, 0.05); batter.head([neck[0] + 0.02, neck[1] + 0.03, 1.63])
  const side = direction === 'leg' ? -1 : direction === 'off' ? 1 : 0
  const back = [-0.12, 0.95 - 0.15 * lift, 0.95 + 0.25 * lift], hit = [-0.05, 1.4, 0.98 + (loft ? 0.12 : 0)], end = [-0.1 + side * 0.18, 1.6, 1.45]
  const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k)
  const hands = s < 0.5 ? mix(back, hit, s * 2) : mix(hit, end, s * 2 - 1)
  batter.limb('a1', neck, hands); batter.limb('a2', [neck[0], neck[1] + 0.1, neck[2] - 0.05], hands)
  // Bat direction: down at rest, back in the lift, down at contact, round in the follow-through
  const rest = [0.1, 0.05, -1], up = [0.05, -0.7, 0.6], through = [side * 0.9 || 0.1, 0.6, 0.7]
  const d = s === 0 ? mix(rest, up, lift) : s < 0.5 ? mix(up, [0.2, 0.15, -1], s * 2) : mix([0.2, 0.15, -1], through, s * 2 - 1)
  const n = Math.hypot(...d), u = d.map((v) => v / n), at = (k) => hands.map((v, i) => v + u[i] * k)
  batter.limb('handle', hands, at(0.28), 0.018, wood)
  bat.position.copy(V(at(0.55))); bat.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), V(u))
}
function poseBowler(t) {
  const run = Math.min(1, t / RELEASE), after = Math.max(0, t - RELEASE), y = 24 - 4.6 * run - 1.2 * ease(after / 0.6), x = 0.62, k = Math.sin(t * 13) * (after > 0.5 ? 0.15 : 0.42)
  const hip = [x, y, 0.9], neck = [x, y - 0.1, 1.45], w = Math.max(0, (t - RELEASE + 0.3) / 0.3) * Math.PI
  bowler.limb('l1', [x - 0.06, y + k, 0.03], hip, 0.05); bowler.limb('l2', [x + 0.06, y - k, 0.03], hip, 0.05); bowler.limb('body', hip, neck, 0.05); bowler.head([x, y - 0.1, 1.68])
  bowler.limb('a1', neck, [x - 0.12, neck[1] + 0.6 * Math.sin(w), 1.45 - 0.6 * Math.cos(Math.min(w, 5))]); bowler.limb('a2', neck, [x + 0.25, neck[1] - 0.3, 1.2])
}

// ---- overlay
const lines = [[[-PITCH.stumpHalfWidth, 0, 0], [-PITCH.stumpHalfWidth, 0, 0.711], [PITCH.stumpHalfWidth, 0, 0.711], [PITCH.stumpHalfWidth, 0, 0]], [[-1.83, 1.22, 0], [1.83, 1.22, 0]], [[-1.32, 1.22, 0], [-1.32, 0, 0], [1.32, 0, 0], [1.32, 1.22, 0]], [[-1.525, 1.3, 0], [-1.525, 20.12, 0], [1.525, 20.12, 0], [1.525, 1.3, 0]]]
$('lines').innerHTML = lines.map((l) => `<path d="M${l.map((p) => { const q = seen(p); return `${q.u.toFixed(1)} ${q.v.toFixed(1)}` }).join('L')}"/>`).join('')
const maskCtx = $('mask').getContext('2d'), maskImage = maskCtx.createImageData(320, 180)

// ---- the innings
let innings, now = null, inFlight = 0, loft = false, demo = false, seq = 0
export const log = []
const worker = new TrackerWorker()
worker.postMessage({ cal: solved.calibration })
worker.onerror = (e) => cover('The tracker stopped', e.message || 'Reload the page to try again.')

const cover = (title, text, button) => { $('cover').hidden = false; $('c-title').textContent = title; $('c-text').textContent = text; $('start').hidden = !button; if (button) $('start').textContent = button }
const call = (text) => { $('call').hidden = !text; $('call').textContent = text ?? '' }

function newInnings() {
  innings = { runs: 0, wickets: 0, balls: [], target: 14 + Math.floor(rand() * 12), errors: [], hits: 0, tracked: 0 }
  $('cover').hidden = true; board(); nextBall()
}
function board() {
  const left = OVERS * 6 - innings.balls.length, need = innings.target - innings.runs
  $('score').textContent = `${innings.runs}-${innings.wickets}`
  $('need').textContent = need > 0 ? `Need ${need} from ${left} ball${left === 1 ? '' : 's'}` : 'Target reached'
  $('balls').innerHTML = innings.balls.map((b) => `<i class="${b === 'W' ? 'w' : b === '4' || b === '6' ? 'b' : ''}">${b === '0' ? '•' : b}</i>`).join('')
}
function nextBall() {
  const d = bowl(rand)
  now = { id: ++seq, t: 0, d, tc: RELEASE + d.contact, hit: null, path: null, swingAt: null, dir: 'straight', loft: false, events: [], phase: 'play', seed: (rand() * 2 ** 31) | 0 }
  now.end = now.tc + 0.55
  if (demo && rand() > 0.1) { const e = (rand() + rand() + rand() - 1.5) * 0.085; now.auto = { t: now.tc - SWING + e, dir: ['leg', 'straight', 'off'][Math.floor(rand() * 3)], loft: rand() < 0.35 } }
  worker.postMessage({ type: 'reset' })
  const q = project([d.flight.bounce[0], d.flight.bounce[1], 0])
  const land = $('land'); land.setAttribute('cx', q.u); land.setAttribute('cy', q.v); land.setAttribute('rx', 420 / q.depth); land.setAttribute('ry', 150 / q.depth)
  $('path').setAttribute('points', ''); $('trail').innerHTML = ''; $('blobs').innerHTML = ''
  call(null)
  for (const m of stumps) { m.rotation.x = 0 }
}
function press(dir, high = loft) {
  if (!now || now.phase !== 'play' || now.swingAt !== null || now.t < RELEASE - 0.1) return
  Object.assign(now, { swingAt: now.t + SWING, dir, loft: high })
  now.hit = strike(now.d, dir, high, now.swingAt - now.tc, rand)
  if (now.hit) { now.path = flightOf(now.hit, $('nets').checked); now.end = now.tc + 0.95 }
}

function pose() {
  const { t, d } = now
  poseBatter(t, now.swingAt, now.dir, now.loft); poseBowler(t)
  const p = t < RELEASE ? null : now.path && t >= now.tc ? now.path.at(t - now.tc) : d.flight.at(t - RELEASE)
  ball.visible = shade.visible = p !== null
  if (p) { ball.position.copy(V(p)); shade.position.copy(V([p[0], p[1], 0.006])) }
  if (!now.hit && d.hitsStumps && p && p[1] < 0) stumps.forEach((m, i) => { m.rotation.x = 0.35 + 0.2 * i })
  if (!now.hit && d.hitsStumps && p && p[1] < -0.02) ball.visible = shade.visible = false
  netting.visible = $('nets').checked
}

/** Advance play in 1/120 s steps; every second step is a 60 fps frame for the tracker. */
let tick = 0, owed = 0, before = null
async function loop(ts) {
  requestAnimationFrame(loop)
  const dt = Math.min(0.05, before === null ? 0 : (ts - before) / 1000); before = ts
  if (!now || now.phase !== 'play') return
  // If the tracker falls behind, play waits for it: no frame is ever skipped
  if (inFlight > 6) return
  owed += dt * (window.RATE ?? ($('fast').checked ? 1 : 0.5))
  let drawn = false
  while (owed >= TICK && now.phase === 'play') {
    owed -= TICK; now.t += TICK; tick++
    if (now.auto && now.t >= now.auto.t) { press(now.auto.dir, now.auto.loft); now.auto = null }
    if (now.t >= now.end) { now.phase = 'judging'; worker.postMessage({ type: 'flush', ball: now.id }) ; break }
    if (tick % 2 === 0) { pose(); renderer.render(scene, cam); drawn = true; send(now) }
  }
  if (!drawn) { pose(); renderer.render(scene, cam) }
}
let queue = Promise.resolve()
function send(b) { // snapshots are taken now, delivered in order
  inFlight++
  const t = b.t, shot = createImageBitmap(renderer.domElement)
  queue = queue.then(() => shot).then((image) => worker.postMessage({ type: 'frame', image, t, ball: b.id }, [image]))
}
const flushLater = worker.postMessage.bind(worker)
worker.postMessage = (m, x) => { if (m.type === 'frame') flushLater(m, x); else queue = queue.then(() => flushLater(m)) }

worker.onmessage = ({ data }) => {
  if (data.type === 'frame') {
    inFlight--
    for (let i = 0; i < data.small.length; i++) { const v = data.small[i] ? 255 : 18; maskImage.data.set([v, v, v, 255], i * 4) }
    maskCtx.putImageData(maskImage, 0, 0)
    if (data.ball !== now?.id) return
    if (window.RATE) (now.frames ??= []).push([data.t, data.blobs.map((b) => [b.u, b.v, b.radius, b.elongation, b.area].map((v) => Math.round(v * 100) / 100))])
    if ($('see').checked) {
      $('blobs').innerHTML = data.blobs.map((b) => `<circle class="blob" cx="${b.u}" cy="${b.v}" r="${Math.max(12, b.radius + 8)}"/>`).join('')
      $('trail').insertAdjacentHTML('beforeend', data.blobs.map((b) => `<circle class="trail" cx="${b.u}" cy="${b.v}" r="3.5"/>`).join(''))
    }
  }
  if (data.ball !== now?.id) return
  now.events.push(...data.events)
  if (data.events.length && $('see').checked) $('path').setAttribute('points', data.events[0].path.map((p) => `${p.u},${p.v}`).join(' '))
  if (data.type === 'done') judge()
}

const deg = (a) => `${Math.round(Math.abs(a))}° ${Math.abs(a) < 0.5 ? '' : a > 0 ? 'off' : 'leg'}`
const turn = (a) => ((a + 540) % 360) - 180
function judge() {
  now.phase = 'result'
  const { hit, d, seed } = now, read = now.events.find((e) => e.kind === 'shot') ?? null, preset = $('preset').value
  const truth = hit && play(hit.speed, hit.angle, hit.elevation, preset, seed)
  const app = read && play(read.speedKmh, read.angleDeg, read.elevationDeg, preset, seed)
  log.push({ truth: hit && { s: hit.speed, a: turn(hit.angle), e: hit.elevation }, read: read && { s: read.speedKmh, a: read.angleDeg, e: read.elevationDeg, n: read.path.length, sure: read.confident }, kind: hit?.quality ?? (d.hitsStumps ? 'bowled' : 'left'), tc: now.tc, frames: now.frames })
  const cell = (id, m, a) => { $(`m-${id}`).textContent = read ? m : 'not seen'; $(`a-${id}`).textContent = hit ? a : 'no hit' }
  cell('speed', `${read?.speedKmh.toFixed(0)} km/h`, `${hit?.speed.toFixed(0)} km/h`)
  cell('angle', deg(read?.angleDeg ?? 0), deg(turn(hit?.angle ?? 0)))
  const up = (a) => `${Math.round(a) || 0}°`
  cell('elev', up(read?.elevationDeg), up(hit?.elevation))

  let result = app, symbol, say
  if (hit) {
    innings.hits++
    if (read) {
      innings.tracked++; innings.errors.push([Math.abs(read.speedKmh / hit.speed - 1) * 100, Math.abs(turn(read.angleDeg - hit.angle))])
      $('note').textContent = (read.confident ? 'Confident, so the app would score this by itself.' : 'Not certain, so the app would ask you before counting it.') + (words(app) === words(truth) ? '' : ` The true shot would have been: ${words(truth)}.`)
    } else { result = truth; $('note').textContent = 'The tracker missed this one. At the nets you would tap the score in; here the true shot counts.' }
  } else if (d.hitsStumps) $('note').textContent = "The app can't tell that you were bowled. You would tap Out."
  else $('note').textContent = read ? 'A false reading: you did not hit it. At the nets you would undo this.' : 'No shot, and the tracker correctly reported none.'
  if (!hit) { result = null; symbol = d.hitsStumps ? 'W' : '0'; say = d.hitsStumps ? 'Bowled' : now.swingAt === null ? 'Left alone' : 'Played and missed' }
  else { symbol = result.outcome === 'caught' ? 'W' : String(result.runs); say = `${hit.quality}. ${words(result)}` }
  if (symbol === 'W') innings.wickets++; else innings.runs += Number(symbol)
  innings.balls.push(symbol); board(); drawMap(result); call(say)
  const over = innings.balls.length >= OVERS * 6 || innings.wickets >= WICKETS || innings.runs >= innings.target
  setTimeout(over ? finish : nextBall, window.RATE ? 0 : 2600)
}
function finish() {
  now = null; call(null)
  const { errors, hits, tracked, runs, wickets, target } = innings, mean = (k) => errors.reduce((s, e) => s + e[k], 0) / errors.length
  const report = hits ? `The tracker read ${tracked} of your ${hits} hits${errors.length ? `, on average ${mean(0).toFixed(0)}% out on speed and ${mean(1).toFixed(0)}° on direction` : ''}.` : 'You did not hit one, so the tracker had nothing to measure.'
  cover(runs >= target ? `You won with ${runs}-${wickets}` : `${runs}-${wickets}, ${target - runs} short`, report, 'Bat again')
  if (window.RATE) newInnings()
}

function drawMap(r) {
  const preset = $('preset').value, b = toMap(0, 0), z = toMap(0, 20.12)
  const named = []
  const men = fielders(preset).map((f) => { const p = toMap(f.x, f.y), on = r?.fielder_involved === f.name, clear = named.every((q) => Math.hypot((p.x - q.x) * 0.6, p.y - q.y) > 4.5); if (clear) named.push(p); return `<circle cx="${p.x}" cy="${p.y}" r="${on ? 2.4 : 1.7}" fill="${on ? '#ffe14d' : '#fff'}"/><text x="${p.x}" y="${p.y + 6}">${clear ? f.short : ''}</text>` }).join('')
  let path = ''
  if (r) {
    const at = r.fielding_position ?? r.end_position, e = toMap(at.x, at.y)
    path = `<line x1="${b.x}" y1="${b.y}" x2="${e.x}" y2="${e.y}" stroke="#a81e2b" stroke-width="1.4"/><circle cx="${e.x}" cy="${e.y}" r="1.6" fill="#a81e2b" stroke="#fff" stroke-width=".5"/>`
  }
  $('map').innerHTML = `<circle cx="50" cy="50" r="50" fill="#5f9150" stroke="#fff" stroke-width="1"/><circle cx="50" cy="50" r="21" fill="#6d9f5d"/><rect x="${b.x - 1.4}" y="${z.y}" width="2.8" height="${b.y - z.y}" fill="#cdb98a"/>${men}${path}<circle cx="${b.x}" cy="${b.y}" r="1.4" fill="#14231a"/>`
}

// ---- controls
$('preset').innerHTML = PRESETS.map((p) => `<option>${p}</option>`).join('')
$('preset').onchange = () => drawMap(null)
const setLoft = (v) => { loft = v; $('loft').setAttribute('aria-pressed', v) }
for (const b of document.querySelectorAll('[data-dir]')) {
  b.onpointerdown = (e) => { e.preventDefault(); press(b.dataset.dir) }
  b.onclick = (e) => { if (e.detail === 0) press(b.dataset.dir) } // keyboard and assistive tech
}
$('loft').onclick = () => setLoft(!loft)
const KEYS = { ArrowLeft: 'leg', ArrowUp: 'straight', ArrowRight: 'off' }
addEventListener('keydown', (e) => {
  if (e.target.matches?.('select')) return
  if (KEYS[e.key]) { e.preventDefault(); if (!e.repeat) press(KEYS[e.key]) }
  else if (e.key === ' ' && !e.target.matches?.('button,input')) { e.preventDefault(); if (!e.repeat) setLoft(!loft) }
})
$('start').onclick = () => { newInnings(); $('start').blur() }
$('demo').onclick = () => { demo = !demo; $('demo').setAttribute('aria-pressed', demo); if (demo && !now) newInnings() }
$('see').onchange = () => { for (const id of ['lines', 'trail', 'blobs', 'path', 'land']) $(id).style.display = $('see').checked ? '' : 'none' }

Object.assign(window, { stick: { log, demo: () => { demo = true; newInnings() }, state: () => now } })
drawMap(null)
now = { t: 0, d: { flight: fly([0, 9, 1], [0, 0, 0], 0.1) }, path: null, hit: null, swingAt: null }; pose(); renderer.render(scene, cam); now = null
cover('Chase the target', 'You have 2 overs and 3 wickets. Press a direction just before the ball reaches the bat: too early drags it to leg, too late slices it to off. The dashed ring shows where the ball will land.', 'Bat')
requestAnimationFrame(loop)
