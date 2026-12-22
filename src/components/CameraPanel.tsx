import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import './CameraPanel.css'
import { calibrate, LANDMARKS, makeProjector, PITCH, scaleCamera, type Calibration, type Pixel, type Placement, type Vec3 } from '../vision/camera'
import type { BallColour } from '../vision/detect'
import type { ShotEvent } from '../vision/shot'
import { openCamera, processingSize, VisionSession, type SessionStats } from '../vision/session'
import { loadSetup, saveSetup } from '../vision/store'

interface CameraPanelProps {
  score: string
  canUndo: boolean
  /** Scores a tracked shot; returns the words to show and speak */
  onShot: (speedKmh: number, angleDeg: number, elevationDeg: number) => string
  onDot: () => void
  onWide: () => void
  onNoBall: () => void
  onOut: () => void
  onUndo: () => void
  onClose: () => void
}

type Source = { kind: 'camera' } | { kind: 'clip'; name: string }
type Mode = 'idle' | 'calibrating' | 'ready' | 'tracking'
interface LastShot { event: ShotEvent; words: string | null }

const COLOURS: Array<[BallColour, string]> = [['red', 'Red'], ['pink', 'Pink'], ['white', 'White'], ['yellow', 'Yellow'], ['any', 'Other']]

function direction(angle: number): string {
  const a = Math.abs(angle)
  if (a < 15) return 'straight'
  const where = a < 60 ? 'in front of square' : a < 120 ? 'square' : 'behind square'
  // Physical side as seen by the batter; off/leg depends on the batting hand
  return `${Math.round(a)}° ${angle > 0 ? 'right' : 'left'}, ${where}`
}

function describe(e: ShotEvent): string {
  const shot = e.kind === 'shot'
    ? `${e.speedKmh.toFixed(0)} km/h, ${direction(e.angleDeg)}, ${e.elevationDeg.toFixed(0)}° ${e.elevationDeg < 0 ? 'down' : 'up'}`.replace('-', '')
    : 'Left alone or missed'
  return e.deliveryKmh === null ? shot : `${shot} (ball in: ${e.deliveryKmh.toFixed(0)} km/h)`
}

function speak(words: string) {
  if (!('speechSynthesis' in window)) return
  window.speechSynthesis.cancel()
  window.speechSynthesis.speak(new SpeechSynthesisUtterance(words))
}

/** The solved pitch drawn over the picture: if it lines up, the maths is right. */
function pitchLines(cal: Calibration): string[] {
  const project = makeProjector(cal.camera)
  const { length: L, stumpHalfWidth: s, stumpHeight: h, poppingCrease: c, returnCrease: r } = PITCH
  const paths: Vec3[][] = [
    [[-s, 0, 0], [-s, 0, h], [s, 0, h], [s, 0, 0], [-s, 0, 0]],
    [[-s, L, 0], [-s, L, h], [s, L, h], [s, L, 0], [-s, L, 0]],
    [[-1.83, c, 0], [1.83, c, 0]], [[-r, 0, 0], [r, 0, 0]], [[-r, 0, 0], [-r, c, 0]], [[r, 0, 0], [r, c, 0]],
    [[-1.83, L - c, 0], [1.83, L - c, 0]],
    [[-1.525, 0, 0], [-1.525, L, 0]], [[1.525, 0, 0], [1.525, L, 0]],
  ]
  return paths.map((path) => {
    let d = '', pen = false
    for (let i = 0; i < path.length - 1; i++) for (let k = 0; k <= 12; k++) {
      const [a, b] = [path[i], path[i + 1]], f = k / 12
      const q = project([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f])
      if (q.depth < 0.5) { pen = false; continue }
      d += `${pen ? 'L' : 'M'}${q.u.toFixed(1)} ${q.v.toFixed(1)}`
      pen = true
    }
    return d
  }).filter(Boolean)
}

export function CameraPanel(props: CameraPanelProps) {
  const { onClose } = props
  const videoRef = useRef<HTMLVideoElement>(null)
  const loupeRef = useRef<HTMLCanvasElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const clipUrlRef = useRef<string | null>(null)
  const sessionRef = useRef<VisionSession | null>(null)
  const propsRef = useRef(props)
  propsRef.current = props

  const [setup, setSetup] = useState(loadSetup)
  const [source, setSource] = useState<Source | null>(null)
  const [mode, setMode] = useState<Mode>('idle')
  const [size, setSize] = useState<{ width: number; height: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [placement, setPlacement] = useState<Placement>(setup.calibration?.placement ?? 'behind-batter')
  const [taps, setTaps] = useState<Record<string, Pixel>>({})
  const [step, setStep] = useState(0)
  const [aim, setAim] = useState<Pixel | null>(null)
  const [stats, setStats] = useState<SessionStats | null>(null)
  const [last, setLast] = useState<LastShot | null>(null)
  const [slowdown, setSlowdown] = useState(1)
  const [clipDone, setClipDone] = useState(false)
  const [clipShots, setClipShots] = useState<ShotEvent[]>([])
  // A clip has its own camera position, so its calibration is not remembered
  const [clipCalibration, setClipCalibration] = useState<Calibration | null>(null)

  useEffect(() => { saveSetup(setup) }, [setup])

  // The stored calibration only applies to the same framing: rotating the
  // phone changes the picture's shape and invalidates it.
  const calibration = useMemo(() => {
    const c = source?.kind === 'clip' ? clipCalibration : setup.calibration
    if (!c || !size) return null
    const sameShape = Math.abs(c.camera.width / c.camera.height - size.width / size.height) < 0.01
    return sameShape ? { ...c, camera: scaleCamera(c.camera, size.width, size.height) } : null
  }, [source, clipCalibration, setup.calibration, size])
  const lines = useMemo(() => (calibration ? pitchLines(calibration) : []), [calibration])

  const stopTracking = useCallback(() => {
    sessionRef.current?.stop()
    sessionRef.current = null
    setStats(null)
  }, [])

  const releaseSource = useCallback(() => {
    stopTracking()
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    if (clipUrlRef.current) URL.revokeObjectURL(clipUrlRef.current)
    clipUrlRef.current = null
  }, [stopTracking])
  useEffect(() => releaseSource, [releaseSource])

  // Keep the screen (and so the camera) awake while tracking
  useEffect(() => {
    if (mode !== 'tracking' || !('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | null = null, ended = false
    const acquire = () => {
      if (document.visibilityState !== 'visible') return
      navigator.wakeLock.request('screen').then((l) => { if (ended) void l.release(); else lock = l }, () => {})
    }
    acquire()
    document.addEventListener('visibilitychange', acquire)
    return () => { ended = true; document.removeEventListener('visibilitychange', acquire); void lock?.release() }
  }, [mode])

  const startCamera = async () => {
    setError(null)
    try {
      releaseSource()
      const stream = await openCamera()
      const video = videoRef.current
      if (!video) { stream.getTracks().forEach((t) => t.stop()); return } // closed while asking
      streamRef.current = stream
      stream.getVideoTracks()[0].addEventListener('ended', () => {
        stopTracking(); setMode('idle'); setSource(null)
        setError('The camera was interrupted. Start it again.')
      })
      video.src = ''
      video.removeAttribute('src')
      video.srcObject = stream
      setSource({ kind: 'camera' })
      setMode('ready')
      await video.play()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const openClip = (file: File) => {
    setError(null)
    releaseSource()
    const video = videoRef.current!
    clipUrlRef.current = URL.createObjectURL(file)
    video.srcObject = null
    video.src = clipUrlRef.current
    video.currentTime = 0.001 // makes iOS paint the first frame
    setClipCalibration(null)
    setClipDone(false)
    setClipShots([])
    setLast(null)
    setSource({ kind: 'clip', name: file.name })
    setMode('ready')
  }

  const onVideoSize = () => {
    const video = videoRef.current
    if (!video?.videoWidth) return
    const next = processingSize(video)
    if (size && (size.width !== next.width || size.height !== next.height) && mode !== 'ready') {
      stopTracking()
      setMode('ready')
      setError('The picture changed shape (was the phone turned?). Mark the pitch again.')
    }
    setSize(next)
  }

  // ---- calibration -------------------------------------------------------
  const beginCalibration = () => { stopTracking(); setTaps({}); setStep(0); setAim(null); setError(null); setLast(null); setMode('calibrating') }

  const finishCalibration = (all: Record<string, Pixel>) => {
    if (!size) return
    const result = calibrate(all, placement, size.width, size.height)
    if (!result.ok) { setError(result.reason); setTaps({}); setStep(0); return }
    setError(null)
    if (source?.kind === 'clip') setClipCalibration(result.calibration)
    else setSetup((s) => ({ ...s, calibration: result.calibration }))
    setMode('ready')
  }

  const advance = (all: Record<string, Pixel>) => {
    setTaps(all)
    setAim(null)
    if (step + 1 >= LANDMARKS.length) finishCalibration(all)
    else setStep(step + 1)
  }

  const pointAt = (e: React.PointerEvent<HTMLElement>): Pixel | null => {
    if (!size) return null
    const box = e.currentTarget.getBoundingClientRect()
    return { u: ((e.clientX - box.left) / box.width) * size.width, v: ((e.clientY - box.top) / box.height) * size.height }
  }

  const onAim = (e: React.PointerEvent<HTMLElement>) => {
    if (mode !== 'calibrating' || (e.type === 'pointermove' && e.buttons === 0)) return
    const p = pointAt(e)
    if (!p || !size) return
    setAim(p)
    const canvas = loupeRef.current, video = videoRef.current, ctx = canvas?.getContext('2d')
    if (!canvas || !video || !ctx) return
    const k = video.videoWidth / size.width, span = 44
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(video, (p.u - span / 2) * k, (p.v - span / 2) * k, span * k, span * k, 0, 0, canvas.width, canvas.height)
  }

  // ---- tracking ----------------------------------------------------------
  const score = useCallback((event: ShotEvent, voice: boolean) => {
    const words = propsRef.current.onShot(event.speedKmh, event.angleDeg, event.elevationDeg)
    setLast({ event, words })
    if (voice) speak(words)
  }, [])

  const voice = setup.voice, colour = setup.colour, isClip = source?.kind === 'clip'
  const startTracking = async () => {
    const video = videoRef.current
    if (!video || !calibration) return
    setError(null)
    setLast(null)
    setClipDone(false)
    setClipShots([])
    stopTracking()
    sessionRef.current = new VisionSession(video, calibration, colour, {
      onStats: setStats,
      onError: (m) => { setError(m); stopTracking(); setMode('ready') },
      onFlushed: () => { stopTracking(); setClipDone(true); setMode('ready') },
      onEvent: (event) => {
        // Only a live, confident shot scores itself. Anything doubtful, and
        // everything from a test clip, waits for a tap.
        if (event.kind === 'shot' && event.confident && !isClip) score(event, voice)
        else setLast({ event, words: null })
        if (isClip) setClipShots((all) => [...all, event])
      },
    }, isClip ? slowdown : null)
    setMode('tracking')
    if (voice) speak('Tracking') // iOS only allows speech first triggered by a tap
    if (isClip) {
      video.currentTime = 0
      video.playbackRate = 0.5 // gives the tracker time to see every frame
      await video.play().catch((e: Error) => { setError(e.message); stopTracking(); setMode('ready') })
    }
  }

  const landmark = LANDMARKS[step]
  const canFinish = Object.keys(taps).length >= 6
  const ready = mode === 'ready' && source !== null
  const slow = mode === 'tracking' && !isClip && stats !== null && stats.fps > 0 && stats.fps < 45

  return (
    <div className="cam-panel" role="dialog" aria-label="Camera">
      <div className="cam-top">
        <strong className="cam-score">{props.score}</strong>
        {mode === 'tracking' && (
          <span className={`cam-stats ${slow ? 'warn' : ''}`}>
            ● {stats ? `${stats.fps.toFixed(0)} fps${stats.dropped ? `, ${stats.dropped} dropped` : ''}` : 'starting'}
          </span>
        )}
        <button className="close-btn" aria-label="Close camera" onClick={onClose}>×</button>
      </div>

      <div className="cam-view">
        <div
          className={`cam-stage ${source ? '' : 'hidden'} ${mode}`}
          style={size ? { aspectRatio: `${size.width} / ${size.height}`, ['--ratio' as string]: size.width / size.height } : undefined}
          onPointerDown={onAim}
          onPointerMove={onAim}
        >
          <video
            ref={videoRef} muted playsInline
            onLoadedMetadata={onVideoSize} onResize={onVideoSize}
            onEnded={() => sessionRef.current?.flush()}
          />
          {size && (
            <svg viewBox={`0 0 ${size.width} ${size.height}`}>
              {mode !== 'calibrating' && lines.map((d, i) => <path key={i} d={d} className="pitch-line" />)}
              {mode === 'calibrating' && Object.entries(taps).map(([id, p]) => <circle key={id} cx={p.u} cy={p.v} r={6} className="tap" />)}
              {mode === 'calibrating' && aim && <path className="aim" d={`M${aim.u - 14} ${aim.v}h28M${aim.u} ${aim.v - 14}v28`} />}
              {mode === 'tracking' && stats?.blobs.map((b, i) => <circle key={i} cx={b.u} cy={b.v} r={9} className="blob" />)}
              {last && mode !== 'calibrating' && <polyline className="shot-path" points={last.event.path.map((p) => `${p.u},${p.v}`).join(' ')} />}
            </svg>
          )}
        </div>
        <div className={`loupe ${mode === 'calibrating' && aim ? '' : 'hidden'} ${aim && size && aim.u < size.width / 2 ? 'right' : ''}`}>
          <canvas ref={loupeRef} width={132} height={132} />
        </div>
        {!source && (
          <div className="cam-intro">
            <p><strong>Set the phone up 3–8 m behind the batter's stumps</strong>, on a tripod about head height, looking down the pitch. The bowler's end works too, but direction is less accurate.</p>
            <p>It must not move once you start. Bright light helps: in the dark the ball blurs.</p>
            <button className="cam-btn primary" onClick={() => void startCamera()}>Start camera</button>
            <label className="cam-btn">
              Test with a saved video
              <input type="file" accept="video/*" onChange={(e) => { const f = e.target.files?.[0]; if (f) openClip(f) }} />
            </label>
          </div>
        )}
      </div>

      <div className="cam-controls">
        {error && <p className="cam-error" role="alert">{error}</p>}

        {ready && (
          <>
            <div className="cam-row">
              <label>Phone is
                <select value={placement} onChange={(e) => setPlacement(e.target.value as Placement)}>
                  <option value="behind-batter">behind the batter</option>
                  <option value="bowlers-end">at the bowler's end</option>
                </select>
              </label>
              <label>Ball
                <select value={colour} onChange={(e) => setSetup((s) => ({ ...s, colour: e.target.value as BallColour }))}>
                  {COLOURS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </label>
              <label><input type="checkbox" checked={voice} onChange={(e) => setSetup((s) => ({ ...s, voice: e.target.checked }))} /> Speak results</label>
              {isClip && (
                <label>Clip speed
                  <select value={slowdown} onChange={(e) => setSlowdown(Number(e.target.value))}>
                    <option value={1}>normal</option>
                    <option value={4}>4× slow-mo</option>
                    <option value={8}>8× slow-mo</option>
                  </select>
                </label>
              )}
            </div>
            <p className="cam-hint">
              {!calibration ? 'Mark the pitch so the phone knows where it is standing.'
                : 'Do the gold lines sit on the real stumps and creases? If not, mark the pitch again.'}
              {clipDone && clipShots.length === 0 && ' No shot was found in that clip.'}
            </p>
            <div className="cam-row">
              <button className={`cam-btn ${calibration ? '' : 'primary'}`} onClick={beginCalibration}>{calibration ? 'Mark again' : 'Mark the pitch'}</button>
              {calibration && <button className="cam-btn primary" onClick={() => void startTracking()}>{isClip ? 'Analyse clip' : 'Lines match, start'}</button>}
            </div>
          </>
        )}

        {mode === 'calibrating' && (
          <>
            <p className="cam-hint"><strong>{landmark.label}</strong> (as you see it on screen). Press, drag to line it up, then Set.{landmark.required ? '' : " Skip it if you can't see it."}</p>
            <div className="cam-row">
              <button className="cam-btn" onClick={() => {
                if (step === 0) { setMode('ready'); return }
                const previous = { ...taps }
                delete previous[LANDMARKS[step - 1].id]
                setTaps(previous); setStep(step - 1); setAim(null)
              }}>Back</button>
              {!landmark.required && <button className="cam-btn" onClick={() => advance(taps)}>Skip</button>}
              {canFinish && <button className="cam-btn" onClick={() => finishCalibration(taps)}>Finish</button>}
              <button className="cam-btn primary" disabled={!aim} onClick={() => aim && advance({ ...taps, [landmark.id]: aim })}>Set</button>
            </div>
          </>
        )}

        {isClip && mode !== 'calibrating' && clipShots.map((e, i) => (
          <p key={i} className="cam-hint">
            <strong>{e.t.toFixed(1)}s:</strong> {describe(e)}{e.confident ? '' : ' (not certain)'}
          </p>
        ))}

        {last && !isClip && mode !== 'calibrating' && (
          <div className="cam-shot">
            <div>
              <strong>{last.words ?? (last.event.kind === 'unplayed' ? 'Left alone or missed?' : 'Was that a shot?')}</strong>
              <span>{describe(last.event)}</span>
            </div>
            {last.words === null && (
              <div className="cam-row">
                <button className="cam-btn" onClick={() => setLast(null)}>Ignore</button>
                <button className="cam-btn primary" onClick={() => {
                  if (last.event.kind === 'shot') score(last.event, voice)
                  else { props.onDot(); setLast(null) }
                }}>{last.event.kind === 'shot' ? 'Count it' : 'Dot ball'}</button>
              </div>
            )}
          </div>
        )}

        {mode === 'tracking' && (
          <>
            {slow && <p className="cam-hint warn">Only {stats!.fps.toFixed(0)} frames a second. Turn off Low Power Mode; fast shots may be missed.</p>}
            <div className="cam-row">
              {!isClip && <>
                <button className="cam-btn" onClick={props.onDot}>Dot</button>
                <button className="cam-btn" onClick={props.onWide}>Wide</button>
                <button className="cam-btn" onClick={props.onNoBall}>No ball</button>
                <button className="cam-btn" onClick={props.onOut}>Out</button>
                <button className="cam-btn" disabled={!props.canUndo} onClick={() => { props.onUndo(); setLast(null) }}>Undo</button>
              </>}
              <button className="cam-btn" onClick={() => { videoRef.current?.[isClip ? 'pause' : 'play'](); stopTracking(); setMode('ready') }}>Stop</button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
