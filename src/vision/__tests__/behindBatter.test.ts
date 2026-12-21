import { describe, expect, it } from 'vitest'
import { itMeasures, watch } from './scenes'

describe('phone behind the batter', () => {
  itMeasures('behind-batter', { speed: 90, angle: 0, elevation: 8 })
  itMeasures('behind-batter', { speed: 110, angle: 35, elevation: 5 })
  itMeasures('behind-batter', { speed: 80, angle: -90, elevation: 12 })
  itMeasures('behind-batter', { speed: 60, angle: 140, elevation: 10 })
  itMeasures('behind-batter', { speed: 70, angle: -40, elevation: 25 }, { shutter: 1 / 120 })
  itMeasures('behind-batter', { speed: 90, angle: 20, elevation: 8 }, { delivery: false })
  itMeasures('behind-batter', { speed: 85, angle: 50, elevation: 10 }, { noise: 14 })
  itMeasures('behind-batter', { speed: 85, angle: 50, elevation: 10 }, { ball: [235, 235, 225] }, 'white')

  it('does not call a ball that is left alone a shot', () => {
    expect(watch('behind-batter', { shot: null, delivery: true }).filter((e) => e.kind === 'shot')).toEqual([])
  }, 30_000)
  it('does not see a shot in a batter just moving about', () => {
    expect(watch('behind-batter', { shot: null, delivery: false })).toEqual([])
  }, 30_000)
})
