import {
  AIR,
  ALL,
  Box,
  DOWN,
  DRY,
  FLOWER,
  REACH,
  ROCK,
  SOURCE,
  flowBytes,
  offer,
  put,
  solve,
  type Facts,
  type World,
} from './model.ts'

type Options = { paused?: ReadonlySet<string>; budget?: number; order?: readonly number[] }

function pending(w: World, f: Facts, delivered: Int8Array) {
  const edges: number[] = []
  for (let e = 0; e < delivered.length; e++) if (offer(w, f, e) > delivered[e]) edges.push(e)
  return edges
}

function same(a: ArrayLike<number>, b: ArrayLike<number>) {
  return a.length === b.length && Array.from(a).every((v, i) => b[i] === v)
}

// Deliberately dense, tiny fixture format, not a .mycraft file. Missing
// delivery rights must survive save/load even when both endpoints are wet.
export class Simulation {
  readonly world: World
  private delivered: Int8Array
  private version = 0
  private facts: Facts

  constructor(w: World) {
    this.world = { box: w.box, kind: w.kind.slice(), permits: w.permits.slice() }
    this.delivered = new Int8Array(w.box.edges.length).fill(DRY)
    this.facts = solve(this.world, this.delivered)
  }

  get bytes() {
    return flowBytes(this.world, this.facts)
  }
  get waiting() {
    return pending(this.world, this.facts, this.delivered)
  }

  edit(p: number, kind: number) {
    const w = this.world
    const before = w.kind[p]
    // Replaying a source preserves its open faces. AIR can still dig out flow.
    if (before === SOURCE && kind === SOURCE) return
    put(w, p, kind)
    // A direct opening authorizes only the faces pointing into the cut.
    if ((before === ROCK || before === SOURCE) && (kind === AIR || kind === FLOWER)) {
      for (let e = 0; e < w.box.edges.length; e++) {
        const donor = Math.floor(e / 5)
        if (w.box.edges[e] === p && w.kind[donor] === SOURCE) w.permits[donor] |= 1 << (e % 5)
      }
    }
    // Retraction is synchronous in the specification. Replacing live flow
    // with an armed tap preserves its legal outgoing deliveries.
    for (let e = 0; e < this.delivered.length; e++) {
      if (w.box.edges[e] === p || (Math.floor(e / 5) === p && kind !== SOURCE))
        this.delivered[e] = DRY
    }
    this.facts = solve(w, this.delivered)
    for (let e = 0; e < this.delivered.length; e++)
      this.delivered[e] = Math.min(this.delivered[e], offer(w, this.facts, e))
    this.version++
  }

  // All offers use one frozen set of facts. Yielding stages work without
  // committing a prefix. A player edit or another commit cancels the batch.
  *prepare({ paused, budget = 192, order }: Options = {}): Generator<void, boolean> {
    if (!Number.isSafeInteger(budget) || budget < 1) throw new Error('Bad work slice')
    const w = this.world,
      version = this.version
    // A work slice cannot freeze just one face of a donor. Capture owner
    // membership and traversal order even if the caller yields mid-wave.
    const owners = new Set(paused)
    const donors = order ? [...order] : w.box.order
    if (
      order &&
      (donors.length !== w.box.size ||
        new Set(donors).size !== donors.length ||
        donors.some((p) => !Number.isInteger(p) || p < 0 || p >= w.box.size))
    )
      throw new Error('Bad donor order')
    const next = this.delivered.slice()
    let count = 0
    for (const p of donors) {
      if (owners.has(w.box.owner[p])) continue
      for (let e = 5 * p; e < 5 * p + 5; e++) {
        const amount = offer(w, this.facts, e)
        if (amount <= next[e]) continue
        next[e] = amount
        if (++count % budget === 0) {
          yield
          if (version !== this.version) return false
        }
      }
    }
    if (!count) return false
    const verified = solve(w, next)
    yield
    if (version !== this.version) return false
    // No await or yield between the sibling writes and their plant effects.
    for (const p of w.box.order)
      if (w.kind[p] === FLOWER && verified.reach[p] !== DRY) w.kind[p] = AIR
    this.delivered = next
    this.facts = verified
    this.version++
    return true
  }

  wave(options: Options = {}) {
    const staged = this.prepare(options)
    let result = staged.next()
    while (!result.done) result = staged.next()
    return result.value
  }

  settle(options: Options = {}) {
    let n = 0
    while (this.wave(options)) {
      // Every wave strictly increases at least one ceiling from -1..7.
      if (++n > this.delivered.length * (REACH + 1)) throw new Error('Wave did not settle')
    }
    return n
  }

  checkpoint() {
    const { box, kind, permits } = this.world
    const waiting = this.waiting
    return JSON.stringify({
      format: 'water-fixture-2',
      min: box.min,
      max: box.max,
      kind: [...kind],
      permits: [...permits],
      flow: [...this.bytes],
      waiting,
      // At rest all legal departures are known. Reconstruct them on import.
      delivered: waiting.length ? [...this.delivered] : null,
    })
  }

  static restore(json: string) {
    const s = JSON.parse(json)
    if (s?.format !== 'water-fixture-2') throw new Error('Invalid fixture version')
    const box = new Box(s.min, s.max)
    function vector(a: unknown, n: number, min: number, max: number): asserts a is number[] {
      if (
        !Array.isArray(a) ||
        a.length !== n ||
        !a.every((v) => Number.isInteger(v) && v >= min && v <= max)
      )
        throw new Error('Invalid fixture vector')
    }
    vector(s.kind, box.size, AIR, SOURCE)
    vector(s.permits, box.size, 0, ALL)
    vector(s.flow, box.size, 0, 255)
    if (!Array.isArray(s.waiting)) throw new Error('Missing frontier')
    const sim = new Simulation({
      box,
      kind: Uint8Array.from(s.kind),
      permits: Uint8Array.from(s.permits),
    })
    for (const p of box.order)
      if (s.permits[p] && s.kind[p] !== SOURCE) throw new Error('Invalid tap')
    const w = sim.world
    if (s.waiting.length) {
      vector(s.delivered, box.edges.length, DRY, REACH)
      sim.delivered = Int8Array.from(s.delivered)
      sim.facts = solve(w, sim.delivered)
      for (let e = 0; e < sim.delivered.length; e++) {
        const value = sim.delivered[e]
        if (value > offer(w, sim.facts, e) || (e % 5 === DOWN && value !== DRY && value !== REACH))
          throw new Error('Unproven delivery')
      }
    } else {
      if (s.delivered !== null) throw new Error('Unexpected frontier')
      sim.facts = solve(w)
      for (let e = 0; e < sim.delivered.length; e++) sim.delivered[e] = offer(w, sim.facts, e)
    }
    if (
      !same(s.flow, sim.bytes) ||
      !same(s.waiting, sim.waiting) ||
      box.order.some((p) => s.kind[p] === FLOWER && sim.facts.reach[p] !== DRY)
    )
      throw new Error('Contradictory water fixture')
    return sim
  }
}
