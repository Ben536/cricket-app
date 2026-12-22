/**
 * The fielding engine must not change by accident. Expected results were
 * produced by the engine as it stood before the camera rebuild (master
 * e5ff4a8). If a deliberate fix changes some, update those rows and say why.
 */
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { calculateTrajectory, simulateDelivery, type FielderConfig } from '../gameEngine'

type Row = [number, number, number, number, 'easy' | 'medium' | 'hard', number, string, ...unknown[]]
const { fields, shots } = JSON.parse(readFileSync('src/__tests__/golden/shots.json', 'utf8')) as {
  fields: Record<string, FielderConfig[]>; shots: Row[]
}

// sin/cos differ in the last digit between macOS and Linux; nothing else may
const same = (a: unknown, b: unknown) =>
  typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 1e-9 : a === b

it('gives the same result as before for every golden shot', () => {
  expect(shots.length).toBe(3320)
  const changed = shots.filter((row) => {
    const [speed, angle, elevation, boundary, difficulty, seed, field, ...expected] = row
    const t = calculateTrajectory(speed, angle, elevation)
    const r = simulateDelivery(speed, angle, elevation, t.landing_x, t.landing_y, t.projected_distance, t.max_height, fields[field], boundary, difficulty, seed)
    const actual = [r.outcome, r.runs, r.is_boundary, r.is_aerial, r.fielder_involved, r.end_position.x, r.end_position.y, r.fielding_time ?? null]
    return actual.some((v, i) => !same(v, expected[i]))
  })
  expect(changed).toEqual([])
})
