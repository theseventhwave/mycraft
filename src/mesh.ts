import { SIZE, HEIGHT, WIDTH, LAYER, index } from './world.ts'
import { tile, opaque, plant, WATER, FLOW, FILLED, isWater, CRYSTAL, GLASS } from './blocks.ts'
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
// Sample the four cells touching a corner. Both chunks see the same
// heights at the seam. Keep lake surfaces level and slope draining streams.
function waterTop(a: Uint8Array, i: number, dx: number, dz: number, original?: Uint8Array) {
  let height = 0
  for (const j of [i, i + dx, i + dz, i + dx + dz]) {
    const id = a[j]
    if (!isWater(id)) continue
    if (isWater(a[j + LAYER])) return 1
    // Repairs over standing water belong to the lake surface. Only a
    // stream crossing a dry bed or ledge slopes down with distance.
    const bed = a[j - LAYER]
    const lake = original?.[j] === WATER || bed === WATER || bed === FILLED
    const distance = id === WATER || lake ? 0 : id - FLOW
    height = Math.max(height, 0.88 - 0.1 * Math.max(0, distance - 1))
  }
  return height
}
// Top faces use the diagonal between (0,1) and (1,0). Sample those same
// triangles at the eye position, including the padded border of the chunk.
export function underwater(a: Uint8Array, x: number, y: number, z: number, original?: Uint8Array) {
  if (y < 0 || y >= HEIGHT) return false
  const i = index(Math.floor(x) & (SIZE - 1), Math.floor(y), Math.floor(z) & (SIZE - 1))
  if (!isWater(a[i])) return false
  const u = x - Math.floor(x),
    v = z - Math.floor(z)
  const h10 = waterTop(a, i, 1, -WIDTH, original),
    h01 = waterTop(a, i, -1, WIDTH, original)
  const surface =
    u + v <= 1
      ? waterTop(a, i, -1, -WIDTH, original) * (1 - u - v) + h10 * u + h01 * v
      : waterTop(a, i, 1, WIDTH, original) * (u + v - 1) + h10 * (1 - v) + h01 * (1 - u)
  return y - Math.floor(y) < surface
}
export function mesh(a: Uint8Array, original?: Uint8Array) {
  const pos: number[] = [],
    uv: number[] = [],
    color: number[] = [],
    indices: number[] = [],
    transparent: number[] = []
  for (let y = 0; y < HEIGHT; y++)
    for (let z = 0; z < SIZE; z++)
      for (let x = 0; x < SIZE; x++) {
        const i = index(x, y, z),
          id = isWater(a[i]) ? WATER : a[i]
        if (!id) continue
        const cross = plant(id),
          liquid = id === WATER
        for (let d = cross ? 6 : 0; d < (cross ? 8 : 6); d++) {
          const [dn, du, dv] = steps[d],
            j = i + dn,
            b = a[j]
          if (
            !cross &&
            (opaque(b) ||
              b === id ||
              (y === 0 && d === 3) ||
              (liquid && (b === GLASS || isWater(b))))
          )
            continue
          const [n, u, v, light] = dirs[d],
            t = tile(id, n[1])
          const start = pos.length / 3
          for (const [s, r] of corners) {
            const vx = x + 0.5 + (n[0] + s * u[0] + r * v[0]) * 0.5,
              vy = y + 0.5 + (n[1] + r * v[1]) * 0.5,
              vz = z + 0.5 + (n[2] + s * u[2] + r * v[2]) * 0.5
            const top =
              liquid && vy > y
                ? y + waterTop(a, i, vx > x ? 1 : -1, vz > z ? WIDTH : -WIDTH, original)
                : vy
            pos.push(vx, top, vz)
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

// A click prioritizes the affected meshes without draining a waterfall's
// backlog in the input handler. Both queues share the same frame budget.
export class MeshQueue {
  private player = new Set<string>()
  private water = new Set<string>()

  add(k: string, immediate: boolean) {
    if (immediate) {
      this.water.delete(k)
      this.player.add(k)
    } else if (!this.player.has(k)) this.water.add(k)
  }
  delete(k: string) {
    this.player.delete(k)
    this.water.delete(k)
  }
  rebuild(build: (k: string) => void) {
    let remaining = 2
    for (const queue of [this.player, this.water]) {
      for (const k of queue) {
        queue.delete(k)
        build(k)
        if (--remaining === 0) return
      }
    }
  }
}
