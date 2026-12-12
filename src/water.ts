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

// A pool fills from the bottom up. An open side or exposed runoff at
// this level makes the column a waterfall. Adjacent vertical feeds can
// fill together, including when an entire layer of the bed is excavated.
function submerged(a: Uint8Array, i: number, original?: Uint8Array) {
  if (!supported(a, i)) return false
  for (const [dx, dz] of directions) {
    const j = i + dx + dz * WIDTH
    const side = a[j]
    if (solid(side) || side === WATER || side === FILLED || side === FLOW) continue
    if (!isFlow(side) || original?.[j] !== WATER) return false
  }
  // Look up through a deepened lake. A falling stream landing in a pit
  // cannot turn into a standing pool just because the pit has walls.
  if (a[i + LAYER] === WATER) return true
  for (let j = i + LAYER; isWater(a[j]); j += LAYER) {
    if (original?.[j] === WATER) return true
  }
  return false
}

// Distances describe the current surface, not a guarantee of supply.
// Trace through wet cells back to a real source before allowing any
// expansion. Each dependency either goes up a layer or spends one step
// of horizontal reach. Thus cycles can never supply themselves.
type ReadChunk = (cx: number, cz: number) => Uint8Array
class Supply {
  private memo = new Map<number, number>()
  private remote = new Map<string, Uint8Array>()
  private read: ReadChunk
  private chunks: Chunks
  constructor(chunks: Chunks, read: ReadChunk) {
    this.chunks = chunks
    this.read = read
  }

  private upstream(x: number, y: number, z: number, remaining: number): number {
    // World coordinates are within ±1,000,000. A 21-bit stride per
    // axis keeps the cell key exact even at the edge of a supply trace.
    const stride = 2 ** 21
    const id = (y * stride + z) * stride + x
    const old = this.memo.get(id)
    if (old !== undefined) {
      // A shortest path works for any sufficient reach. A failed search
      // only rules out paths within the distance already checked.
      if (old >= 0) return old <= remaining ? old : Infinity
      if (remaining < -old) return Infinity
    }
    const k = key(chunk(x), chunk(z))
    // A long stream may cross the visible boundary. Inspect its upstream
    // terrain and edits without activating or ticking any remote work.
    let cells = this.chunks.get(k)?.cells ?? this.remote.get(k)
    if (!cells) {
      cells = this.read(chunk(x), chunk(z))
      this.remote.set(k, cells)
    }
    const result = this.distance(x, y, z, cells, remaining)
    this.memo.set(id, result === Infinity ? -remaining - 1 : result)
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

  // Reuse at most 64 offscreen chunks (~1.6 MiB) across ticks. Only
  // terrain survives a tick. Proofs of supply always start fresh.
  private remote = new Map<string, Uint8Array>()

  private remember(k: string, cells: Uint8Array) {
    this.remote.delete(k)
    this.remote.set(k, cells)
    if (this.remote.size > 64) this.remote.delete(this.remote.keys().next().value!)
    return cells
  }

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
    // A border edit can invalidate an offscreen neighbour's padding too.
    if (this.remote.size) {
      for (let i = chunk(x - 1); i <= chunk(x + 1); i++)
        for (let j = chunk(z - 1); j <= chunk(z + 1); j++) this.remote.delete(key(i, j))
    }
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
        if (isFlow(column[i])) this.add(x, level, z)
      }
      this.add(x - 1, level, z)
      this.add(x + 1, level, z)
      this.add(x, level, z - 1)
      this.add(x, level, z + 1)
    }
  }

  loaded(cx: number, cz: number) {
    const k = key(cx, cz)
    this.remote.delete(k)
    this.resident.add(k)
    const region = this.regions.get(k)
    if (region) for (const cell of region.values()) this.queue.add(cell)
  }

  unloaded(k: string, cells?: Uint8Array) {
    if (cells) this.remember(k, cells)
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

  // An unchanged cell can regain supply while its neighbours are paused.
  // Relay the check downstream only. Every edge drops a level or advances
  // the horizontal distance, so a settled stream can't keep waking itself.
  private relay(x: number, y: number, z: number, a: Uint8Array, i: number, distance: number) {
    const below = a[i - LAYER]
    if (below === AIR || plant(below) || isFlow(below)) this.add(x, y - 1, z)
    if (distance >= REACH || !supported(a, i)) return
    for (const [dx, dz] of directions) {
      const id = a[i + dx + dz * WIDTH]
      if (id === AIR || plant(id) || (isFlow(id) && id > FLOW + distance))
        this.add(x + dx, y, z + dz)
    }
  }

  // Read one immutable batch. All proofs expire before applying its writes.
  step(chunks: Chunks, read: ReadChunk) {
    const supply = new Supply(chunks, (cx, cz) => {
      const k = key(cx, cz)
      return this.remember(k, this.remote.get(k) ?? read(cx, cz))
    })
    const writes: Edit[] = []
    const relays: Cell[] = []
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
        const next =
          distance === Infinity
            ? AIR
            : distance === 0 && submerged(a, i, regionData.original)
              ? FILLED
              : FLOW + distance
        if (was === next && isFlow(was)) relays.push(cell)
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
    for (const [x, y, z] of relays) {
      const a = chunks.get(key(chunk(x), chunk(z)))!.cells
      const i = index(x & (SIZE - 1), y, z & (SIZE - 1))
      this.relay(x, y, z, a, i, Math.max(0, a[i] - FLOW))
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
