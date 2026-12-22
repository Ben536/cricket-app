/** The app's ShotDetector, unmodified, plus a small picture of what it saw moving. */
import type { Calibration } from '../src/vision/camera'
import { ShotDetector } from '../src/vision/shot'

const W = 1280, H = 720, S = 4
let cal: Calibration, detector: ShotDetector, last = 0
const ctx = new OffscreenCanvas(W, H).getContext('2d', { willReadFrequently: true })!

self.onmessage = ({ data }: MessageEvent) => {
  if (data.cal) cal = data.cal
  if (data.type === 'reset') detector = new ShotDetector(cal, 'red')
  else if (data.type === 'frame') {
    ctx.drawImage(data.image, 0, 0); data.image.close()
    const t0 = performance.now()
    const events = detector.pushFrame({ t: (last = data.t), data: ctx.getImageData(0, 0, W, H).data })
    const ms = performance.now() - t0
    const small = new Uint8Array((W / S) * (H / S)), mask = detector.blobs.mask
    for (let i = 0; i < mask.length; i++) if (mask[i]) small[((i / W / S) | 0) * (W / S) + (((i % W) / S) | 0)] = 1
    self.postMessage({ type: 'frame', ball: data.ball, t: data.t, ms, blobs: detector.latest, events, small }, { transfer: [small.buffer] })
  } else if (data.type === 'flush') {
    const e = detector.flush(last)
    self.postMessage({ type: 'done', ball: data.ball, events: e ? [e] : [] })
  }
}
