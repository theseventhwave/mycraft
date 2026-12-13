// A batch owns all provisional changes. Generators yield between cells so
// the caller can abandon a stale proof without publishing half a wave.
import { AIR, FLOW, FILLED, REACH, WATER, isFlow, isWater, solid } from './blocks.ts'
import { HEIGHT, chunk, key, type Edit } from './world.ts'

export type Cell = [number, number, number]
export type Operation = [number, number, number, number, number] // position, old material, new material

// Exact integer keys across the whole playable range, with room for a halo.
const Z = 2 ** 21,
  Y = Z * Z
const steps = [1, -1, Z, -Z, -Y, Y]
export const pos = (x: number, y: number, z: number) => x + y * Y + z * Z
export function coords(p: number): Cell {
  const y = Math.round(p / Y),
    z = Math.round((p - y * Y) / Z)
  return [p - y * Y - z * Z, y, z]
}
export const region = ([x, , z]: Cell | Edit) => key(chunk(x), chunk(z))
export function inside(x: number, y: number, z: number) {
  return y >= 0 && y < HEIGHT && Math.abs(x) <= 1e6 && Math.abs(z) <= 1e6
}

// Bits 0..4 authorize faces of a permanent tap. One nibble per outgoing
// edge holds reach+1, so a delivered zero is distinct from no delivery.
const faces = 31
const shift = (d: number) => 5 + 4 * d
const delivered = (word: number, d: number) => ((word >> shift(d)) & 15) - 1
const set = (word: number, d: number, r: number) =>
  (word & ~(15 << shift(d))) | ((r + 1) << shift(d))
const reach = (id: number) => (id === WATER ? REACH : isFlow(id) ? REACH - (id & 7) : -1)

export class Batch {
  private read: (p: number) => number
  private channel: (p: number) => number
  cells = new Map<number, number>()
  channels = new Map<number, number>()
  // Donors whose frontier membership needs replacing at commit.
  touched = new Set<number>()
  waiting = new Set<number>()

  constructor(read: (p: number) => number, channel: (p: number) => number) {
    this.read = read
    this.channel = channel
  }
  get(p: number) {
    return this.cells.get(p) ?? this.read(p)
  }
  word(p: number) {
    return this.channels.get(p) ?? this.channel(p)
  }
  private bed(p: number) {
    // A stack of permanent sources carries support exactly as far as its base.
    while (p >= Y / 2) {
      p -= Y
      const id = this.get(p)
      if (id !== WATER) return id >= FILLED || solid(id)
    }
    return true
  }
  private offer(p: number, d: number, id: number, grounded: boolean) {
    if (id === WATER && !(this.word(p) & (1 << d))) return -1
    const r = d === 4 ? REACH : grounded ? reach(id) - 1 : -1
    if (r < 0) return -1
    const dest = this.get(p + steps[d])
    return dest < 0 || dest === WATER || solid(dest) ? -1 : r
  }

  // Wet cells are the only possible members of a retained region. Stop at
  // the first dry member, open edge or missing bed. A fall never ends a walk.
  private *retain(starts: Set<number>, donors?: Set<number>) {
    const open = new Map<number, Set<number>>()
    for (const start of starts) {
      yield
      starts.delete(start)
      const level = Math.round(start / Y)
      if (open.get(level)?.has(start) || !isFlow(this.get(start)) || this.get(start) >= FILLED)
        continue
      const seen = new Set<number>()
      const group = [start]
      seen.add(start)
      let closed = true
      for (let i = 0; i < group.length && closed; i++) {
        yield
        const p = group[i]
        if (!this.bed(p)) {
          closed = false
          break
        }
        for (let d = 0; d < 4; d++) {
          const q = p + steps[d],
            id = this.get(q)
          if (
            open.get(level)?.has(q) ||
            id < 0 ||
            (id === WATER ? !this.bed(q) : !solid(id) && !isFlow(id))
          ) {
            closed = false
            break
          }
          if (!isFlow(id)) continue
          if (!seen.has(q)) {
            seen.add(q)
            group.push(q)
          }
        }
      }
      if (!closed) {
        // Cache a witnessed leak for this pass. A new bed invalidates
        // the negative result at every affected height above it.
        let failed = open.get(level)
        if (!failed) open.set(level, (failed = new Set()))
        for (const p of group) {
          yield
          failed.add(p)
        }
        continue
      }
      for (const p of group) {
        yield
        this.cells.set(p, this.get(p) | 8)
        // A bed can enable an upper donor and close its neighbours, even
        // through a stack of previously suspended sources.
        for (let q = p + Y; isWater(this.get(q)); q += Y) {
          yield
          open.delete(Math.round(q / Y))
          donors?.add(q)
          this.touched.add(q)
          if (this.get(q) !== WATER) {
            starts.add(q)
            break
          }
          for (let d = 0; d < 4; d++) starts.add(q + steps[d])
        }
      }
    }
  }

  private arrive(p: number, r: number, starts: Set<number>) {
    const old = this.get(p)
    if (reach(old) >= r) return false
    this.cells.set(p, (old >= FILLED ? FILLED : FLOW) + REACH - r)
    if (!isFlow(old)) starts.add(p)
    this.touched.add(p)
    return true
  }

  // Rebuild only the wet dependencies adjacent to an edit. Adjacent source
  // blocks have independent beds. Following them sideways would scan a sea.
  *prove(seeds: Iterable<number>, legacy = false) {
    const wet = new Set<number>()
    for (const p of seeds) {
      yield
      if (isWater(this.get(p))) wet.add(p)
      this.touched.add(p)
      for (const delta of steps) if (isWater(this.get(p + delta))) wet.add(p + delta)
    }
    for (const p of wet) {
      yield
      this.touched.add(p)
      const source = this.get(p) === WATER
      for (let d = 0; d < 6; d++) {
        const q = p + steps[d],
          id = this.get(q)
        if (isFlow(id) || (id === WATER && (!source || d >= 4))) wet.add(q)
      }
    }
    // Revoke all previous derived facts. Replay only the transfers that
    // actually occurred. This breaks cycles and preserves alternate routes.
    const donors = new Set<number>()
    for (const p of wet) {
      yield
      if (this.get(p) === WATER) donors.add(p)
      else this.cells.set(p, AIR)
    }
    while (donors.size) {
      const starts = new Set<number>()
      for (const p of donors) {
        yield
        donors.delete(p)
        const id = this.get(p),
          bed = this.bed(p)
        let word = this.word(p)
        for (let d = 0; d < 5; d++) {
          const q = p + steps[d]
          if (!wet.has(q) || this.get(q) === WATER) continue
          // Preview saves lack permissions. Only recover faces into water
          // already present, never a pending coordinate or untouched air.
          if (legacy && id === WATER) {
            word |= 1 << d
            this.channels.set(p, word)
          }
          const offer = this.offer(p, d, id, bed)
          const amount = legacy ? offer : Math.min(delivered(word, d), offer)
          if (amount >= 0 && this.arrive(q, amount, starts)) donors.add(q)
        }
      }
      yield* this.retain(starts, donors)
    }
    for (const p of wet) {
      yield
      const id = this.get(p)
      let word = this.word(p)
      if (!isWater(id)) word = 0
      else {
        const bed = this.bed(p)
        for (let d = 0; d < 5; d++) {
          // A transfer into dry air never counts as delivered, even if
          // the donor could legally wet that destination on the next wave.
          const r = isFlow(this.get(p + steps[d])) ? this.offer(p, d, id, bed) : -1
          const cap = legacy ? r : Math.min(r, delivered(word, d))
          word = set(word, d, cap)
        }
      }
      this.channels.set(p, word)
    }
  }

  // Restore the last committed geometry before replaying ordered player
  // edits. No new departure is allowed between these retractions.
  *rewind(ops: Operation[]) {
    for (let i = ops.length - 1; i >= 0; i--) {
      yield
      const [x, y, z, before, after] = ops[i]
      const p = pos(x, y, z)
      if (this.get(p) !== after) throw Error('Inconsistent water edit')
      this.cells.set(p, before)
    }
  }
  *edit([x, y, z, before, after]: Operation) {
    const p = pos(x, y, z)
    this.cells.set(p, after)
    this.channels.set(p, after === WATER ? this.word(p) | faces : 0)
    for (let d = 0; d < 5; d++) {
      const q = p - steps[d]
      if (!isWater(this.get(q))) continue
      let word = set(this.word(q), d, -1)
      if (
        (solid(before) || before === WATER) &&
        !solid(after) &&
        after !== WATER &&
        this.get(q) === WATER
      )
        word |= 1 << d
      this.channels.set(q, word)
    }
    // In a pristine lake a cut changes only its immediate neighbours
    // and the stack resting on it. Avoid proving an untouched sea floor.
    this.touched.add(p)
    // A dry-to-dry edit cannot affect water directly below it. Only a
    // wet cell can supply a fall, and containment never depends on a roof.
    // Still check side walls, the bed above and any displaced water.
    const dry = !isWater(before) && !isWater(after)
    for (let level = p; ; level += Y) {
      yield
      for (const delta of steps) {
        if (dry && level === p && delta === -Y) continue
        const q = level + delta,
          id = this.get(q)
        if (isFlow(id)) {
          yield* this.prove([p])
          return
        }
        if (id === WATER && this.word(q)) this.touched.add(q)
      }
      if (this.get(level + Y) !== WATER) break
    }
  }

  *advance(active: Iterable<number>) {
    // Freeze all offers first. A newly arrived cell cannot relay this
    // wave, even when its neighbour already has a weaker stream.
    const arrivals = new Map<number, number>()
    for (const p of active) {
      yield
      this.touched.add(p)
      const id = this.get(p)
      if (!isWater(id)) continue
      let word = this.word(p)
      const bed = this.bed(p)
      for (let d = 0; d < 5; d++) {
        const r = this.offer(p, d, id, bed)
        if (r <= delivered(word, d)) continue
        word = set(word, d, r)
        const q = p + steps[d]
        arrivals.set(q, Math.max(r, arrivals.get(q) ?? -1))
      }
      this.channels.set(p, word)
    }
    const starts = new Set<number>()
    for (const [p, r] of arrivals) {
      yield
      this.arrive(p, r, starts)
    }
    yield* this.retain(starts)
  }

  *frontier() {
    for (const p of this.touched) {
      yield
      const id = this.get(p)
      if (!isWater(id)) continue
      const word = this.word(p),
        bed = this.bed(p)
      for (let d = 0; d < 5; d++)
        if (this.offer(p, d, id, bed) > delivered(word, d)) {
          this.waiting.add(p)
          break
        }
    }
  }
}
