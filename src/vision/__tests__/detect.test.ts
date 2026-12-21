import { describe, expect, it } from 'vitest'
import { colourMatches } from '../detect'
import { splitAtKinks, Tracker, type Track } from '../track'

const GRASS = [95, 130, 80] as const
const blend = (c: number[], alpha: number) => c.map((v, k) => alpha * (v - GRASS[k])) as [number, number, number]

describe('ball colour', () => {
  it('recognises a red ball however blurred, but not a bat', () => {
    for (const alpha of [1, 0.5, 0.2]) expect(colourMatches('red', blend([150, 30, 35], alpha), GRASS)).toBe(true)
    expect(colourMatches('red', blend([200, 170, 110], 1), GRASS)).toBe(false)
    expect(colourMatches('any', blend([200, 170, 110], 1), GRASS)).toBe(true)
  })
})

describe('tracking', () => {
  const at = (u: number, v: number) => ({ u, v, radius: 4, elongation: 1, area: 50 })
  it('follows a mover past a stationary blob and across a missed frame', () => {
    const tracker = new Tracker(1280), done: Track[] = []
    for (let i = 0; i < 20; i++) {
      const blobs = [at(300, 300)]
      if (i < 12 && i !== 6) blobs.push(at(100 + 12 * i, 200 - 3 * i))
      done.push(...tracker.push(i / 60, blobs))
    }
    expect(done.map((t) => t.points.length)).toEqual([11])
  })
  it('cuts a path at a corner but not on a smooth curve', () => {
    const path = (f: (i: number) => [number, number]): Track => ({
      id: 1, done: true, points: Array.from({ length: 24 }, (_, i) => ({ ...at(...f(i)), t: i / 60 })),
    })
    expect(splitAtKinks(path((i) => [10 * i, 200 + 0.4 * i * i]))).toHaveLength(1)
    const parts = splitAtKinks(path((i) => [i < 12 ? 10 * i : 240 - 10 * i, 5 * i]))
    expect(parts.map((p) => p.points.length)).toEqual([12, 12])
  })
})
