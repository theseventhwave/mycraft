import { chunk, index, key, type Edit } from './world.ts'
import { Batch, coords, inside, pos, region, type Cell, type Operation } from './water-solve.ts'

export type { Cell, Operation }
export type WaterState = { water?: Cell[]; channels?: Edit[]; operations?: Operation[] }
type Section = { cells: Uint8Array; original?: Uint8Array }
type Chunks = Map<string, Section>
type ReadChunk = (cx: number, cz: number) => Section
type Write = (edit: Edit, original: number) => void

// Keep sparse records by owning chunk. A captured version is acknowledged
// only if no intervening publication dirtied that owner again.
class Regions<T extends Cell | Edit> {
  records = new Map<string, Map<number, T>>()
  private dirty = new Map<string, number>()
  private revision = 0
  constructor(entries: T[] = []) {
    for (const e of entries) this.replace(pos(e[0], e[1], e[2]), region(e), e, true)
  }
  replace(p: number, k: string, value?: T, loading = false) {
    let values = this.records.get(k)
    const old = values?.get(p)
    if ((!old && !value) || (old && value && old[3] === value[3])) return
    if (value) {
      if (!values) this.records.set(k, (values = new Map()))
      values.set(p, value)
    } else {
      values!.delete(p)
      if (!values!.size) this.records.delete(k)
    }
    if (!loading) this.dirty.set(k, ++this.revision)
  }
  snapshot() {
    const entries: T[] = []
    for (const cells of this.records.values()) for (const e of cells.values()) entries.push(e)
    return entries
  }
  pending() {
    const versions = new Map(this.dirty)
    const chunks = new Map<string, T[]>()
    for (const k of versions.keys()) chunks.set(k, Array.from(this.records.get(k)?.values() ?? []))
    return {
      chunks,
      committed: () => {
        for (const [k, v] of versions) if (this.dirty.get(k) === v) this.dirty.delete(k)
      },
    }
  }
}

export class Water {
  private activeOwners = new Set<string>()
  private resident = new Set<string>()
  private pendingCells: Regions<Cell>
  private channels: Regions<Edit>
  private operations: Operation[]
  private remote = new Map<string, Section>()
  private generated = false
  private job?: Generator<void, () => Edit[]>

  constructor({ water, channels, operations = [] }: WaterState = {}) {
    this.pendingCells = new Regions(water)
    this.channels = new Regions(channels)
    this.operations = operations.slice()
  }

  changed(x: number, y: number, z: number, before: number, after: number) {
    if (!inside(x, y, z) || before === after) return
    this.job = undefined
    this.operations.push([x, y, z, before, after])
    for (let i = chunk(x - 1); i <= chunk(x + 1); i++)
      for (let j = chunk(z - 1); j <= chunk(z + 1); j++) this.remote.delete(key(i, j))
  }
  private remember(k: string, value: Section) {
    this.remote.delete(k)
    this.remote.set(k, value)
    if (this.remote.size > 64) this.remote.delete(this.remote.keys().next().value!)
    return value
  }
  loaded(cx: number, cz: number) {
    const k = key(cx, cz)
    this.remote.delete(k)
    this.resident.add(k)
    if (this.pendingCells.records.has(k)) this.activeOwners.add(k)
  }
  unloaded(k: string, cells?: Uint8Array, original?: Uint8Array) {
    if (cells) this.remember(k, { cells, original })
    this.resident.delete(k)
    this.activeOwners.delete(k)
  }
  snapshot() {
    return this.pendingCells.snapshot()
  }
  checkpoint() {
    return {
      water: this.snapshot(),
      channels: this.channels.snapshot(),
      operations: this.operations.slice(),
    }
  }
  pending() {
    const frontier = this.pendingCells.pending(),
      ledger = this.channels.pending()
    return {
      chunks: frontier.chunks,
      channels: ledger.chunks,
      operations: this.operations.slice(),
      committed: () => {
        frontier.committed()
        ledger.committed()
      },
    }
  }
  get active() {
    return !!this.job || !!this.operations.length || !!this.activeOwners.size
  }
  get busy() {
    return !!this.job
  }

  private *prepare(chunks: Chunks, read: ReadChunk, write: Write) {
    // Freeze membership only for this wave. Loading terrain can change
    // residency but cannot make a newly reached neighbour depart early.
    const owners = new Set(this.resident)
    const active = new Set<number>()
    for (const k of owners) {
      for (const p of this.pendingCells.records.get(k)?.keys() ?? []) {
        yield
        active.add(p)
      }
    }
    const section = (x: number, z: number) => {
      const cx = chunk(x),
        cz = chunk(z),
        k = key(cx, cz)
      const cached = chunks.get(k) ?? this.remote.get(k)
      if (cached) return cached
      this.generated = true
      return this.remember(k, read(cx, cz))
    }
    const material = (p: number) => {
      const [x, y, z] = coords(p)
      if (!inside(x, y, z)) return -1
      return section(x, z).cells[index(x & 15, y, z & 15)]
    }
    const batch = new Batch(
      material,
      (p) => this.channels.records.get(region(coords(p)))?.get(p)?.[3] ?? 0,
    )
    yield* batch.rewind(this.operations)
    for (const op of this.operations) yield* batch.edit(op)
    for (const p of batch.touched) {
      yield
      if (owners.has(region(coords(p)))) active.add(p)
    }
    yield* batch.advance(active)
    yield* batch.frontier()
    const writes: Edit[] = [],
      bases: number[] = []
    for (const [p, id] of batch.cells) {
      yield
      const [x, y, z] = coords(p)
      const { cells, original } = section(x, z)
      const i = index(x & 15, y, z & 15)
      if (cells[i] === id) continue
      writes.push([x, y, z, id])
      bases.push((original ?? cells)[i])
    }
    const updates: [number, string, Cell, number][] = []
    for (const p of batch.touched) {
      yield
      const c = coords(p),
        k = region(c)
      const word = batch.word(p)
      if (
        word !== (this.channels.records.get(k)?.get(p)?.[3] ?? 0) ||
        !!this.pendingCells.records.get(k)?.has(p) !== batch.waiting.has(p)
      )
        updates.push([p, k, c, word])
    }
    // One publication point. Nothing before this point mutated a saveable
    // cell, token or plant. The write callback updates all resident halos.
    return () => {
      for (const [p, k, c, word] of updates) {
        this.channels.replace(p, k, word ? [...c, word] : undefined)
        this.pendingCells.replace(p, k, batch.waiting.has(p) ? c : undefined)
        if (this.pendingCells.records.has(k) && this.resident.has(k)) this.activeOwners.add(k)
        else this.activeOwners.delete(k)
      }
      this.operations = []
      for (let i = 0; i < writes.length; i++) {
        const e = writes[i]
        this.remote.delete(region(e))
        write(e, bases[i])
      }
      return writes
    }
  }

  // The game resumes a large wave on successive frames. A player edit
  // drops the generator, preserving the last commit and ordered edit log.
  step(chunks: Chunks, read: ReadChunk, write: Write, limit = Infinity, deadline = Infinity) {
    if (!this.active) return []
    const job = (this.job ??= this.prepare(chunks, read, write))
    for (let i = 0; i < limit; i++) {
      const next = job.next()
      if (next.done) {
        this.job = undefined
        return next.value()
      }
      // A single cold terrain read can consume the remaining frame budget.
      if (this.generated || (i & 31) === 31) {
        this.generated = false
        if (performance.now() >= deadline) break
      }
    }
    return []
  }
}
