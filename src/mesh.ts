import { SIZE, HEIGHT, WIDTH, LAYER, index } from './world.ts'
import { tile, opaque, plant, WATER, CRYSTAL, GLASS } from './blocks.ts'
type V = [number, number, number]
const X: V = [1, 0, 0],
  Y: V = [0, 1, 0],
  Z: V = [0, 0, 1],
  NX: V = [-1, 0, 0],
  NZ: V = [0, 0, -1]
const diagonal = Math.SQRT1_2
const dirs: [V, V, V, number][] = [
  [X, NZ, Y, 0.61],
  [NX, Z, Y, 0.81],
  [Y, X, NZ, 1],
  [[0, -1, 0], X, Z, 0.44],
  [Z, X, Y, 0.86],
  [NZ, NX, Y, 0.68],
  [[0, 0, 0], [diagonal, 0, diagonal], Y, 1],
  [[0, 0, 0], [diagonal, 0, -diagonal], Y, 0.94],
]
const step = ([x, y, z]: V) => x + y * LAYER + z * WIDTH
const steps = dirs.map(([n, u, v]) => [step(n), step(u), step(v)])
const corners = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
]
export function mesh(a: Uint8Array) {
  const pos: number[] = [],
    uv: number[] = [],
    color: number[] = [],
    indices: number[] = [],
    transparent: number[] = []
  for (let y = 0; y < HEIGHT; y++)
    for (let z = 0; z < SIZE; z++)
      for (let x = 0; x < SIZE; x++) {
        const i = index(x, y, z),
          id = a[i]
        if (!id) continue
        const cross = plant(id),
          liquid = id === WATER
        for (let d = cross ? 6 : 0; d < (cross ? 8 : 6); d++) {
          const [dn, du, dv] = steps[d],
            j = i + dn,
            b = a[j]
          if (!cross && (opaque(b) || b === id || (y === 0 && d === 3) || (liquid && b === GLASS)))
            continue
          const [n, u, v, light] = dirs[d],
            t = tile(id, n[1])
          const start = pos.length / 3
          for (const [s, r] of corners) {
            const vx = x + 0.5 + (n[0] + s * u[0] + r * v[0]) * 0.5,
              vy = y + 0.5 + (n[1] + r * v[1]) * 0.5,
              vz = z + 0.5 + (n[2] + s * u[2] + r * v[2]) * 0.5
            pos.push(vx, vy - (liquid && vy > y && a[i + LAYER] !== WATER ? 0.12 : 0), vz)
            uv.push(
              ((t % 8) + (s < 0 ? 0.008 : 0.992)) / 8,
              1 - (Math.floor(t / 8) + (r < 0 ? 0.992 : 0.008)) / 4,
            )
            const block = (k: number) => (a[k] && opaque(a[k]) ? 1 : 0)
            const m = block(j + s * du),
              h = block(j + r * dv)
            const occ = cross || liquid ? 0 : m && h ? 3 : m + h + block(j + s * du + r * dv)
            const brightness =
              id === CRYSTAL ? 1.45 : light * (1 - occ * 0.16) * Math.min(1, 0.49 + y * 0.032)
            color.push(brightness, brightness, brightness)
          }
          const dst = liquid || id === GLASS ? transparent : indices
          dst.push(start, start + 1, start + 2, start, start + 2, start + 3)
        }
      }
  return {
    pos: new Float32Array(pos),
    uv: new Float32Array(uv),
    color: new Float32Array(color),
    indices: new Uint32Array(indices.concat(transparent)),
    count: indices.length,
  }
}
