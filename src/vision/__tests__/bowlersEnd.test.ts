import { describe, expect, it } from 'vitest'
import { itMeasures, watch } from './scenes'

describe("phone at the bowler's end", () => {
  itMeasures('bowlers-end', { speed: 90, angle: 0, elevation: 8 })
  itMeasures('bowlers-end', { speed: 95, angle: 85, elevation: 3 })
  itMeasures('bowlers-end', { speed: 70, angle: -40, elevation: 25 })
  // Left so close to where it arrived that it is tracked through the bat
  itMeasures('bowlers-end', { speed: 40, angle: 10, elevation: 2 })

  it('does not call a ball that is left alone a shot', () => {
    expect(watch('bowlers-end', { shot: null, delivery: true }).filter((e) => e.kind === 'shot')).toEqual([])
  }, 30_000)
})
