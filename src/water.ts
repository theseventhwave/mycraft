import { AIR, FLOW, REACH, WATER, isFlow, isWater, solid, plant } from './blocks.ts'
import { chunk, HEIGHT, index, key, LAYER, SIZE, WIDTH, type Edit } from './world.ts'

export type Cell = [number, number, number]
const sides = [1, -1, WIDTH, -WIDTH]
const budget = 192

// Recompute from incoming water only. Falling columns never feed upwards.
// Every horizontal step loses strength, so loops drain after a dam closes.
function incoming(a: Uint8Array, i: number, y: number) {
  if (isWater(a[i + LAYER])) return FLOW
  let distance = REACH + 1
  for (const offset of sides) {
    const id = a[i + offset]
    if (!isWater(id)) continue
    // Fall first. A column spreads again when it lands on a solid bed.
    const bed = a[i + offset - LAYER]
    if (y > 0 && bed !== WATER && !solid(bed)) continue
    distance = Math.min(distance, id === WATER ? 1 : id - FLOW + 1)
  }
  return distance <= REACH ? FLOW + distance : AIR
}

export class Water {
  private queue = new Map<string, Cell>()
  private waiting = new Map<string, Map<string, Cell>>()

  constructor(pending: Cell[] = []) {
    for (const cell of pending) this.queue.set(cell.join(','), cell)
  }

  private add(x: number, y: number, z: number) {
    if (y < 0 || y >= HEIGHT || Math.abs(x) > 1e6 || Math.abs(z) > 1e6) return
    this.queue.set(x + ',' + y + ',' + z, [x, y, z])
  }

  // Wake only cells that can read this block as a supply or as support.
  changed(x: number, y: number, z: number, supportChanged: boolean) {
    this.add(x, y, z)
    this.add(x, y - 1, z)
    for (let level = y; level <= y + Number(supportChanged); level++) {
      this.add(x - 1, level, z)
      this.add(x + 1, level, z)
      this.add(x, level, z - 1)
      this.add(x, level, z + 1)
    }
  }

  loaded(cx: number, cz: number) {
    const k = key(cx, cz)
    const cells = this.waiting.get(k)
    if (!cells) return
    this.waiting.delete(k)
    for (const [id, cell] of cells) this.queue.set(id, cell)
  }

  snapshot() {
    const cells = [...this.queue.values()]
    for (const region of this.waiting.values()) {
      for (const cell of region.values()) cells.push(cell)
    }
    return cells
  }

  get active() {
    return this.queue.size > 0
  }

  // Read the same padded cells as the mesher, even at unloaded borders.
  // Decide a whole wave before applying writes so iteration order is immaterial.
  step(chunks: Map<string, { cells: Uint8Array }>) {
    const writes: Edit[] = []
    let remaining = budget
    for (const [id, cell] of this.queue) {
      if (!remaining--) break
      this.queue.delete(id)
      const [x, y, z] = cell
      const k = key(chunk(x), chunk(z))
      const a = chunks.get(k)?.cells
      if (!a) {
        let region = this.waiting.get(k)
        if (!region) this.waiting.set(k, (region = new Map()))
        region.set(id, cell)
        continue
      }
      const i = index(x & (SIZE - 1), y, z & (SIZE - 1))
      const was = a[i]
      if (was !== AIR && !isFlow(was) && !plant(was)) continue
      const next = incoming(a, i, y)
      if (next !== was && (next || !plant(was))) writes.push([x, y, z, next])
    }
    for (const [x, y, z] of writes) this.changed(x, y, z, false)
    return writes
  }
}
