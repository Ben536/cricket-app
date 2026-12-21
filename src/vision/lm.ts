/**
 * Small dense Levenberg-Marquardt with a numeric Jacobian. Every problem here
 * has 7 parameters and under ~200 residuals, so simplicity beats speed.
 */

/** Solve A x = b (Gaussian elimination, partial pivoting). Null if singular. */
export function solveLinear(A: number[][], b: number[]): number[] | null {
  const n = b.length
  const M = A.map((row, i) => [...row, b[i]])
  for (let c = 0; c < n; c++) {
    let p = c
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r
    if (!(Math.abs(M[p][c]) > 1e-14)) return null
    ;[M[c], M[p]] = [M[p], M[c]]
    for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / M[c][c]
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]
    }
  }
  const x = new Array<number>(n).fill(0)
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n]
    for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k]
    x[r] = s / M[r][r]
  }
  return x
}

/** Least-squares solve of a tall system given as rows [a..., b]. */
export function solveLeastSquares(rows: number[][]): number[] | null {
  const n = rows[0].length - 1
  const A = Array.from({ length: n }, () => new Array<number>(n).fill(0))
  const b = new Array<number>(n).fill(0)
  for (const row of rows) {
    for (let i = 0; i < n; i++) {
      b[i] += row[i] * row[n]
      for (let j = 0; j < n; j++) A[i][j] += row[i] * row[j]
    }
  }
  return solveLinear(A, b)
}

export interface LMResult {
  params: number[]
  /** Sum of squared (already sigma-weighted) residuals */
  cost: number
}

const sumSq = (r: number[]) => {
  let s = 0
  for (const v of r) s += v * v
  return Number.isFinite(s) ? s : Infinity
}

export function levenbergMarquardt(
  residuals: (p: number[]) => number[],
  start: number[],
  steps: number[],
  maxIterations = 40,
): LMResult {
  const n = start.length
  let p = [...start]
  let r = residuals(p)
  let cost = sumSq(r)
  let lambda = 1e-3
  for (let it = 0; it < maxIterations && Number.isFinite(cost); it++) {
    const J: number[][] = []
    for (let j = 0; j < n; j++) {
      const hi = [...p], lo = [...p]
      hi[j] += steps[j]
      lo[j] -= steps[j]
      const a = residuals(hi), b = residuals(lo)
      J.push(a.map((v, i) => (v - b[i]) / (2 * steps[j])))
    }
    const H = J.map((ji) => J.map((jk) => ji.reduce((s, v, i) => s + v * jk[i], 0)))
    const g = J.map((ji) => -ji.reduce((s, v, i) => s + v * r[i], 0))
    let improved = false
    for (let attempt = 0; attempt < 8; attempt++) {
      const damped = H.map((row, i) => row.map((v, k) => (i === k ? v * (1 + lambda) + 1e-12 : v)))
      const d = solveLinear(damped, g)
      if (d) {
        const next = p.map((v, i) => v + d[i])
        const nr = residuals(next)
        const nc = sumSq(nr)
        if (nc < cost) {
          const gain = (cost - nc) / cost
          p = next; r = nr; cost = nc
          lambda = Math.max(lambda / 5, 1e-9)
          improved = gain > 1e-7
          break
        }
      }
      lambda *= 6
    }
    if (!improved) break
  }
  return { params: p, cost }
}
