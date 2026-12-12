import { AIR, FILLED, FLOW, REACH, WATER, isFlow, isWater, solid, plant } from './blocks.ts'
import { chunk, HEIGHT, index, key, LAYER, SIZE, WIDTH, type Edit } from './world.ts'

export type Cell = [number, number, number]
const budget = 192

type Chunks = Map<string, { cells: Uint8Array; original?: Uint8Array }>
const directions = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const

// A stream can spread across a bed or across a full water column that
// reaches the bed. A falling column can't act as a floor for itself.
function supported(a: Uint8Array, i: number) {
  for (let j = i - LAYER; j >= 0; j -= LAYER) {
    if (solid(a[j])) return true
    if (a[j] !== WATER && a[j] !== FILLED) return false
  }
  return true
}

// Distances describe the current surface, not a guarantee of supply.
// Trace through wet cells back to a real source before allowing any
// expansion. Each dependency either goes up a layer or spends one step
// of horizontal reach. Thus cycles can never supply themselves.
type ReadChunk = (cx: number, cz: number) => Uint8Array
class Supply {
  private memo = new Map<string, number>()
  private remote = new Map<string, Uint8Array>()
  private read: ReadChunk
  private chunks: Chunks
  constructor(chunks: Chunks, read: ReadChunk) {
    this.chunks = chunks
    this.read = read
  }

  private upstream(x: number, y: number, z: number, remaining: number): number {
    const id = x + ',' + y + ',' + z + ',' + remaining
    const old = this.memo.get(id)
    if (old !== undefined) return old
    const k = key(chunk(x), chunk(z))
    // A long stream may cross the visible boundary. Inspect its upstream
    // terrain and edits without activating or ticking any remote work.
    let cells = this.chunks.get(k)?.cells ?? this.remote.get(k)
    if (!cells) {
      cells = this.read(chunk(x), chunk(z))
      this.remote.set(k, cells)
    }
    const result = this.distance(x, y, z, cells, remaining)
    this.memo.set(id, result)
    return result
  }

  distance(x: number, y: number, z: number, a: Uint8Array, remaining: number): number {
    const i = index(x & (SIZE - 1), y, z & (SIZE - 1))
    const above = a[i + LAYER]
    if (above === WATER) return 0
    if (isFlow(above)) {
      const vertical = this.upstream(x, y + 1, z, REACH)
      if (vertical !== Infinity) return 0
    }
    if (!remaining) return Infinity
    let best = Infinity
    for (const [dx, dz] of directions) {
      const j = i + dx + dz * WIDTH
      const id = a[j]
      if (!isWater(id) || !supported(a, j)) continue
      if (id === WATER) return 1
      // This edge costs one step. Only a strictly shorter path can improve best.
      const parent = this.upstream(x + dx, y, z + dz, Math.min(remaining - 1, best - 2))
      best = Math.min(best, parent + 1)
      if (best === 1) return best
    }
    return best
  }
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
  changed(x: number, y: number, z: number, column?: Uint8Array) {
    this.add(x, y, z)
    this.add(x, y - 1, z)
    // Changing a bed affects every donor resting on the same column.
    // Include its first flowing cell, then stop at the end of the stack.
    for (let level = y; level < HEIGHT; level++) {
      if (level > y) {
        if (!column) break
        const i = index(x & (SIZE - 1), level, z & (SIZE - 1))
        if (!isWater(column[i])) break
        if (level > y + 1 && column[i - LAYER] !== WATER && column[i - LAYER] !== FILLED) break
      }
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

  // Read one immutable batch. All proofs expire before applying its writes.
  step(chunks: Chunks, read: ReadChunk) {
    const supply = new Supply(chunks, read)
    const writes: Edit[] = []
    const supportChanges = new Set<Edit>()
    let remaining = budget
    for (const cell of this.queue) {
      if (!remaining--) break
      this.queue.delete(cell)
      const [x, y, z] = cell
      const k = key(chunk(x), chunk(z))
      const regionData = chunks.get(k)
      if (!regionData) {
        this.unloaded(k)
        continue
      }
      const a = regionData.cells
      const i = index(x & (SIZE - 1), y, z & (SIZE - 1))
      const was = a[i]
      if (was === AIR || isFlow(was) || plant(was)) {
        const distance = supply.distance(x, y, z, a, REACH)
        const lake = regionData.original?.[i] === WATER
        const next = distance === Infinity ? AIR : distance === 0 && lake ? FILLED : FLOW + distance
        if (next !== was && (next || !plant(was))) {
          const edit: Edit = [x, y, z, next]
          writes.push(edit)
          if (was === FILLED || next === FILLED) supportChanges.add(edit)
        }
      }
      const region = this.regions.get(k)!
      region.delete(cell.join(','))
      if (!region.size) this.regions.delete(k)
      this.dirty.set(k, ++this.revision)
    }
    for (const edit of writes) {
      const [x, y, z] = edit
      this.changed(
        x,
        y,
        z,
        supportChanges.has(edit) ? chunks.get(key(chunk(x), chunk(z)))!.cells : undefined,
      )
    }
    return writes
  }
}
