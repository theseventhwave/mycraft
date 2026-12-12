import { AIR, FILLED, FLOW, REACH, WATER, isFlow, isWater, solid, plant } from './blocks.ts'
import { chunk, HEIGHT, index, key, LAYER, SIZE, WIDTH, type Edit } from './world.ts'

export type Cell = [number, number, number]
const sides = [1, -1, WIDTH, -WIDTH]
const budget = 192

// Recompute from incoming water only. Falling columns never feed upwards.
// Every horizontal step loses strength, so loops drain after a dam closes.
function incoming(a: Uint8Array, i: number, y: number) {
  if (isWater(a[i + LAYER])) {
    // A repaired underwater block supports the surface, but a waterfall
    // must keep falling. Neither becomes a permanent source.
    return sides.some((offset) => a[i + offset] === WATER) ? FILLED : FLOW
  }
  let distance = REACH + 1
  for (const offset of sides) {
    const id = a[i + offset]
    if (!isWater(id)) continue
    // Fall first. A column spreads again when it lands on a solid bed.
    const bed = a[i + offset - LAYER]
    if (y > 0 && bed !== WATER && bed !== FILLED && !solid(bed)) continue
    distance = Math.min(distance, id === WATER || id === FILLED ? 1 : id - FLOW + 1)
  }
  return distance <= REACH ? FLOW + distance : AIR
}

export class Water {
  // Only resident chunks contribute to the tick queue. The per-chunk
  // index owns the pending cells even while a region is unloaded.
  private queue = new Set<Cell>()
  private regions = new Map<string, Map<string, Cell>>()
  private resident = new Set<string>()
  private dirty = new Map<string, number>()
  private revision = 0

  constructor(pending: Cell[] = []) {
    for (const cell of pending) this.schedule(cell, true)
  }

  private schedule(cell: Cell, restored = false) {
    const [x, y, z] = cell
    const k = key(chunk(x), chunk(z))
    const id = cell.join(',')
    let region = this.regions.get(k)
    if (!region) this.regions.set(k, (region = new Map()))
    if (region.has(id)) return
    region.set(id, cell)
    if (!restored) this.dirty.set(k, ++this.revision)
    if (this.resident.has(k)) this.queue.add(cell)
  }

  private add(x: number, y: number, z: number) {
    if (y < 0 || y >= HEIGHT || Math.abs(x) > 1e6 || Math.abs(z) > 1e6) return
    this.schedule([x, y, z])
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
    this.resident.add(k)
    const region = this.regions.get(k)
    if (region) for (const cell of region.values()) this.queue.add(cell)
  }

  unloaded(k: string) {
    this.resident.delete(k)
    const region = this.regions.get(k)
    if (region) for (const cell of region.values()) this.queue.delete(cell)
  }

  snapshot() {
    const cells: Cell[] = []
    for (const region of this.regions.values()) {
      for (const cell of region.values()) cells.push(cell)
    }
    return cells
  }

  // Freeze only changed regions alongside the block edits. An empty
  // region deletes its last saved work. Later ticks must survive the ack.
  pending() {
    const versions = new Map(this.dirty)
    const chunks = new Map<string, Cell[]>()
    for (const k of versions.keys()) {
      chunks.set(k, Array.from(this.regions.get(k)?.values() ?? []))
    }
    return {
      chunks,
      committed: () => {
        for (const [k, version] of versions) if (this.dirty.get(k) === version) this.dirty.delete(k)
      },
    }
  }

  get active() {
    return this.queue.size > 0
  }

  // Read the same padded cells as the mesher, even at unloaded borders.
  // Decide a whole wave before applying writes so iteration order is immaterial.
  step(chunks: Map<string, { cells: Uint8Array }>) {
    const writes: Edit[] = []
    const supportChanges = new Set<Edit>()
    let remaining = budget
    for (const cell of this.queue) {
      if (!remaining--) break
      this.queue.delete(cell)
      const [x, y, z] = cell
      const k = key(chunk(x), chunk(z))
      const a = chunks.get(k)?.cells
      if (!a) {
        this.unloaded(k)
        continue
      }
      const region = this.regions.get(k)!
      region.delete(cell.join(','))
      if (!region.size) this.regions.delete(k)
      this.dirty.set(k, ++this.revision)
      const i = index(x & (SIZE - 1), y, z & (SIZE - 1))
      const was = a[i]
      if (was !== AIR && !isFlow(was) && !plant(was)) continue
      const next = incoming(a, i, y)
      if (next !== was && (next || !plant(was))) {
        const edit: Edit = [x, y, z, next]
        writes.push(edit)
        if (was === FILLED || next === FILLED) supportChanges.add(edit)
      }
    }
    for (const edit of writes) this.changed(edit[0], edit[1], edit[2], supportChanges.has(edit))
    return writes
  }
}
