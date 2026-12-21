/**
 * Pumps frames from a <video> (live camera or a saved clip) into the worker.
 */
import type { Calibration, Pixel } from './camera'
import type { BallColour } from './detect'
import type { ShotEvent } from './shot'
import type { FromWorker, ToWorker } from './worker'

export const PROCESS_LONG_SIDE = 1280
const MAX_IN_FLIGHT = 3

export interface SessionStats { fps: number; dropped: number; ms: number; blobs: Pixel[] }

export interface SessionCallbacks {
  onEvent: (e: ShotEvent) => void
  onStats: (s: SessionStats) => void
  onError: (message: string) => void
  onFlushed?: () => void
}

export function processingSize(video: { videoWidth: number; videoHeight: number }): { width: number; height: number } {
  const k = Math.min(1, PROCESS_LONG_SIDE / Math.max(video.videoWidth, video.videoHeight, 1))
  return { width: Math.round(video.videoWidth * k), height: Math.round(video.videoHeight * k) }
}

/** Ask for the rear camera at 60fps; phones that cannot do it give less. */
export async function openCamera(): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('The camera only works on a secure (https) page.')
  }
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60 },
      },
    })
  } catch (e) {
    const name = (e as DOMException).name
    if (name === 'NotAllowedError') throw new Error('Camera permission was refused. Allow it in the browser settings and try again.')
    if (name === 'NotFoundError') throw new Error('No camera found on this device.')
    throw e
  }
}

/**
 * Seconds for this frame. Speed is distance over TIME, so callback time (which
 * jitters by a whole frame) is the last resort. One clock is chosen per
 * session: mixing them would look like the ball jumping.
 */
type Clock = 'capture' | 'media' | 'callback'
function chooseClock(meta: VideoFrameCallbackMetadata, firstMediaTime: number, clip: boolean): Clock {
  if (clip) return 'media'
  if (meta.captureTime !== undefined) return 'capture'
  return meta.mediaTime > firstMediaTime ? 'media' : 'callback'
}

export class VisionSession {
  private worker: Worker
  private inFlight = 0
  private dropped = 0
  private frameTimes: number[] = []
  private ms = 0
  private running = true
  private warm = false // the first frame waits for the worker to load; not a fault
  private lastStats = 0
  private clock: Clock | null = null
  private firstMediaTime: number | null = null
  private video: HTMLVideoElement
  private cb: SessionCallbacks
  private slowdown: number | null

  /** slowdown: null for the live camera; for clips, playback seconds per real second */
  constructor(video: HTMLVideoElement, calibration: Calibration, colour: BallColour, cb: SessionCallbacks, slowdown: number | null) {
    this.video = video
    this.cb = cb
    this.slowdown = slowdown
    this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
    this.worker.onmessage = ({ data }: MessageEvent<FromWorker>) => this.receive(data)
    this.worker.onerror = (e) => cb.onError(e.message || 'The ball tracker failed to start.')
    this.send({ type: 'configure', calibration, colour })
    this.schedule()
  }

  private send(m: ToWorker, transfer: Transferable[] = []) {
    this.worker.postMessage(m, transfer)
  }

  private schedule() {
    if (!this.running) return
    this.video.requestVideoFrameCallback((now, meta) => {
      this.schedule()
      void this.frame(now, meta)
    })
  }

  private async frame(now: number, meta: VideoFrameCallbackMetadata) {
    if (this.firstMediaTime === null) { this.firstMediaTime = meta.mediaTime; return }
    this.clock ??= chooseClock(meta, this.firstMediaTime, this.slowdown !== null)
    const t = this.clock === 'media' ? meta.mediaTime / (this.slowdown ?? 1)
      : this.clock === 'capture' ? (meta.captureTime ?? now) / 1000 : now / 1000
    const previous = this.frameTimes[this.frameTimes.length - 1]
    if (previous !== undefined && t <= previous) return // same picture presented twice
    this.frameTimes.push(t)
    if (this.frameTimes.length > 60) this.frameTimes.shift()
    if (this.inFlight >= MAX_IN_FLIGHT) { if (this.warm) this.dropped++; return }
    this.inFlight++
    try {
      const image = await createImageBitmap(this.video)
      if (!this.running) { image.close(); return }
      this.send({ type: 'frame', image, t }, [image])
    } catch {
      this.inFlight--
      this.dropped++
    }
  }

  private receive(m: FromWorker) {
    if (!this.running) return
    if (m.type === 'event') this.cb.onEvent(m.event)
    else if (m.type === 'error') this.cb.onError(m.message)
    else if (m.type === 'flushed') this.cb.onFlushed?.()
    else {
      this.inFlight--
      this.warm = true
      this.ms += 0.1 * (m.ms - this.ms)
      const now = performance.now()
      if (now - this.lastStats < 100) return
      this.lastStats = now
      const f = this.frameTimes
      const fps = f.length > 5 ? (f.length - 1) / (f[f.length - 1] - f[0]) : 0
      this.cb.onStats({ fps, dropped: this.dropped, ms: this.ms, blobs: m.blobs })
    }
  }

  /** A clip finished: judge any ball still in flight. */
  flush() { this.send({ type: 'flush' }) }

  stop() {
    this.running = false
    this.worker.terminate()
  }
}
