// Finite specification for #8. No production world, scheduling or rendering code.
// Geometry and water are separate. All missing horizontal neighbours are open
// exits, never support or writable destinations. Only world y = 0 has a base.
export const AIR = 0,
  ROCK = 1,
  FLOWER = 2,
  SOURCE = 3
export const REACH = 7,
  DRY = -1,
  DOWN = 4,
  ALL = 31
export type Point = [number, number, number]
const dirs: Point[] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 0, 1],
  [0, 0, -1],
  [0, -1, 0],
]
const limit = 1_000_000

export class Box {
  readonly min: Point
  readonly max: Point
  readonly size: number
  readonly edges: Int32Array
  readonly owner: string[] = []
  readonly order: number[] = []
  readonly base: number
  constructor(min: Point, max: Point) {
    for (const p of [min, max]) {
      if (
        !Array.isArray(p) ||
        p.length !== 3 ||
        !p.every(Number.isSafeInteger) ||
        Math.abs(p[0]) > limit ||
        Math.abs(p[2]) > limit ||
        p[1] < 0 ||
        p[1] >= 80
      )
        throw new Error('Outside world')
    }
    this.min = [...min]
    this.max = [...max]
    if (min.some((n, d) => n > max[d])) throw new Error('Inverted box')
    const layer = (max[0] - min[0] + 1) * (max[2] - min[2] + 1)
    this.size = layer * (max[1] - min[1] + 1)
    // Fixture guard. This engine deliberately scans the entire box.
    if (this.size > 250_000) throw new Error('Reference fixture too large')
    this.base = min[1] === 0 ? layer : 0
    this.edges = new Int32Array(5 * this.size).fill(-1)
    for (let y = min[1]; y <= max[1]; y++)
      for (let z = min[2]; z <= max[2]; z++)
        for (let x = min[0]; x <= max[0]; x++) {
          const p = this.index(x, y, z)
          this.order.push(p)
          this.owner.push(Math.floor(x / 16) + ',' + Math.floor(z / 16))
          for (let d = 0; d < 5; d++) {
            const [dx, dy, dz] = dirs[d]
            this.edges[5 * p + d] = this.index(x + dx, y + dy, z + dz)
          }
        }
  }
  private index(x: number, y: number, z: number) {
    const [a, b, c] = this.min,
      [u, v, w] = this.max
    if (x < a || x > u || y < b || y > v || z < c || z > w) return -1
    return ((y - b) * (w - c + 1) + z - c) * (u - a + 1) + x - a
  }
  at(x: number, y: number, z: number) {
    const p = this.index(x, y, z)
    if (p < 0 || ![x, y, z].every(Number.isInteger)) throw new Error('Outside fixture')
    return p
  }
}

export type World = { box: Box; kind: Uint8Array; permits: Uint8Array }
export function world(min: Point, max: Point): World {
  const box = new Box(min, max)
  return { box, kind: new Uint8Array(box.size), permits: new Uint8Array(box.size) }
}

// Use for initial fixture construction. Player edits go through Simulation.edit.
export function put(w: World, p: number, kind: number, mask = kind === SOURCE ? ALL : 0) {
  if (
    !Number.isInteger(p) ||
    p < 0 ||
    p >= w.box.size ||
    !Number.isInteger(kind) ||
    kind < AIR ||
    kind > SOURCE ||
    !Number.isInteger(mask) ||
    mask < 0 ||
    mask > ALL ||
    (kind !== SOURCE && mask !== 0)
  )
    throw new Error('Invalid material or source permissions')
  w.kind[p] = kind
  w.permits[p] = mask
}

export type Facts = { reach: Int8Array; holds: Uint8Array }
function bed(box: Box, f: Facts, p: number) {
  return p < box.base || f.holds[box.edges[5 * p + DOWN]] === 1
}

// An outgoing edge encodes donor and face, never chunk activation.
export function offer(w: World, f: Facts, e: number) {
  const p = Math.floor(e / 5),
    d = e % 5,
    q = w.box.edges[e]
  if (q < 0 || w.kind[q] === ROCK || w.kind[q] === SOURCE || f.reach[p] === DRY) return DRY
  if (w.kind[p] === SOURCE && !(w.permits[p] & (1 << d))) return DRY
  if (d === DOWN) return REACH
  return bed(w.box, f, p) ? f.reach[p] - 1 : DRY
}

// Enumerate complete horizontal components in the actual geometry, including
// dry members. Sources are fixed-level boundaries only if grounded. A falling
// column is an ordinary member regardless of reach. Roofs play no role.
function retain(w: World, f: Facts, order: readonly number[]) {
  const { box, kind } = w
  const seen = new Uint8Array(box.size)
  let changed = false
  for (const start of order) {
    if (kind[start] === ROCK || seen[start]) continue
    if (kind[start] === SOURCE) {
      if (!f.holds[start] && bed(box, f, start)) {
        f.holds[start] = 1
        changed = true
      }
      continue
    }
    const group = [start]
    seen[start] = 1
    let closed = true
    for (let i = 0; i < group.length; i++) {
      const p = group[i]
      if (f.reach[p] === DRY || !bed(box, f, p)) closed = false
      for (let d = 0; d < 4; d++) {
        const q = box.edges[5 * p + d]
        if (q < 0) closed = false
        else if (kind[q] === SOURCE) {
          if (!bed(box, f, q)) closed = false
        } else if (kind[q] !== ROCK && !seen[q]) {
          seen[q] = 1
          group.push(q)
        }
      }
    }
    if (closed)
      for (const p of group)
        if (!f.holds[p]) {
          f.holds[p] = 1
          changed = true
        }
  }
  return changed
}

// Unrestricted least solution by default. During wave playback an optional
// edge ceiling limits each proof to deliveries that have actually occurred.
export function solve(
  w: World,
  ceilings?: Int8Array,
  order: readonly number[] = w.box.order,
): Facts {
  const { box, kind } = w
  const f = { reach: new Int8Array(box.size).fill(DRY), holds: new Uint8Array(box.size) }
  for (const p of box.order) {
    if (kind[p] === SOURCE) f.reach[p] = REACH
    if (kind[p] === ROCK) f.holds[p] = 1
  }
  let changed = true
  while (changed) {
    changed = false
    for (const p of order) {
      if (f.reach[p] === DRY) continue
      for (let e = p * 5; e < p * 5 + 5; e++) {
        const amount = Math.min(offer(w, f, e), ceilings?.[e] ?? REACH)
        if (amount === DRY) continue
        const q = box.edges[e]
        if (amount > f.reach[q]) {
          f.reach[q] = amount
          changed = true
        }
      }
    }
    if (retain(w, f, order)) changed = true
  }
  return f
}

// Proposed v2 derived bytes. 0 denotes no derived flow in this separate plane.
export function encode(remaining: number, supported: boolean) {
  if (!Number.isInteger(remaining) || remaining < 0 || remaining > REACH)
    throw new Error('Bad reach')
  return 240 + REACH - remaining + (supported ? 8 : 0)
}
export function decode(id: number) {
  if (!Number.isInteger(id) || id < 240 || id > 255) throw new Error('Bad flow byte')
  return { remaining: REACH - (id & 7), supported: !!(id & 8) }
}
export function surface(id: number) {
  const { remaining, supported } = decode(id)
  return supported ? 0.88 : 0.88 - 0.1 * Math.max(0, REACH - remaining - 1)
}
export function flowBytes(w: World, f: Facts) {
  const bytes = new Uint8Array(w.box.size)
  for (const p of w.box.order)
    if (w.kind[p] !== SOURCE && f.reach[p] !== DRY) bytes[p] = encode(f.reach[p], !!f.holds[p])
  return bytes
}
