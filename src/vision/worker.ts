/** Runs the ball tracking off the main thread. Frames in, shots out. */
import type { Calibration, Pixel } from './camera'
import type { BallColour } from './detect'
import { ShotDetector, type ShotEvent } from './shot'

export type ToWorker =
  | { type: 'configure'; calibration: Calibration; colour: BallColour }
  | { type: 'frame'; image: ImageBitmap; t: number }
  | { type: 'flush' }

export type FromWorker =
  | { type: 'frame'; ms: number; blobs: Pixel[] }
  | { type: 'event'; event: ShotEvent }
  | { type: 'flushed' }
  | { type: 'error'; message: string }

const post = (m: FromWorker) => self.postMessage(m)
let detector: ShotDetector | null = null
let context: OffscreenCanvasRenderingContext2D | null = null
let lastT = 0

self.onmessage = ({ data }: MessageEvent<ToWorker>) => {
  try {
    if (data.type === 'configure') {
      const { width, height } = data.calibration.camera
      detector = new ShotDetector(data.calibration, data.colour)
      context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })
      if (!context) throw new Error('This browser cannot read camera frames.')
    } else if (data.type === 'frame') {
      const started = performance.now()
      if (detector && context) {
        const { width, height } = context.canvas
        context.drawImage(data.image, 0, 0, width, height)
        const pixels = context.getImageData(0, 0, width, height).data
        lastT = data.t
        for (const event of detector.pushFrame({ t: data.t, data: pixels })) post({ type: 'event', event })
      }
      data.image.close()
      post({ type: 'frame', ms: performance.now() - started, blobs: detector?.latest.map(({ u, v }) => ({ u, v })) ?? [] })
    } else {
      const event = detector?.flush(lastT)
      if (event) post({ type: 'event', event })
      post({ type: 'flushed' })
    }
  } catch (e) {
    post({ type: 'error', message: (e as Error).message })
  }
}
