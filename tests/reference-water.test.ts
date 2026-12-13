import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  AIR,
  ALL,
  SOURCE,
  ROCK,
  FLOWER,
  DRY,
  world,
  put,
  solve,
  encode,
  decode,
  flowBytes,
  surface,
  type World,
} from './reference/model.ts'
import { Simulation } from './reference/waves.ts'
import { crosscheck } from './reference/crosscheck.ts'

// Rectangular fixture builder. Inclusive coordinates throughout.
function fill(
  w: World,
  kind: number,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  z0: number,
  z1: number,
) {
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) put(w, w.box.at(x, y, z), kind)
}

function compare(w: World) {
  const f = solve(w)
  assert.deepEqual(f, crosscheck(w))
  const s = new Simulation(w)
  s.settle()
  assert.deepEqual(s.bytes, flowBytes(w, f))
  assert.deepEqual(s.waiting, [])
  assert.equal(s.wave(), false)
  return f
}

test('overlapping runoff cannot create four airborne outlets', () => {
  const w = world([-11, 0, -11], [11, 4, 11])
  fill(w, ROCK, -11, 11, 0, 0, -11, 11)
  for (const [x, z] of [
    [0, 0],
    [2, 0],
    [-2, 0],
    [0, 2],
    [0, -2],
  ])
    put(w, w.box.at(x, 4, z), SOURCE)
  const f = compare(w)
  for (let x = -8; x <= 8; x++)
    for (let z = -8; z <= 8; z++)
      if (Math.abs(x) + Math.abs(z) <= 8) assert.ok(f.reach[w.box.at(x, 1, z)] >= 1)
  assert.equal(f.reach[w.box.at(9, 1, 0)], 0)
  assert.equal(f.reach[w.box.at(10, 1, 0)], DRY)
  assert.equal(f.holds[w.box.at(0, 1, 0)], 0)
  for (const [x, z] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ])
    assert.equal(f.reach[w.box.at(x, 2, z)], DRY)
})

test('falls, a roof and a completely sealed channel have distinct outcomes', () => {
  for (const mode of ['one', 'two', 'roof', 'sealed', 'floor spring']) {
    const w = world([-1, 0, -1], [12, 4, 1])
    fill(w, ROCK, -1, 12, 0, 1, -1, 1)
    fill(w, AIR, 0, 12, 1, 1, 0, 0)
    put(w, w.box.at(0, 4, 0), SOURCE)
    if (mode !== 'one') put(w, w.box.at(2, mode === 'floor spring' ? 1 : 4, 0), SOURCE)
    if (mode === 'roof') put(w, w.box.at(3, 2, 0), ROCK)
    if (mode === 'sealed') put(w, w.box.at(10, 1, 0), ROCK)
    const f = compare(w)
    const spill = mode === 'sealed' || mode === 'floor spring'
    assert.equal(f.reach[w.box.at(1, 2, 0)], spill ? 6 : DRY, mode)
    assert.equal(f.reach[w.box.at(1, 2, 1)], spill ? 5 : DRY, mode)
  }
})

test('a distant cap beyond dry space never changes the near pool, a watertight seal does', () => {
  const w = world([-3, 0, -2], [12, 4, 2])
  fill(w, ROCK, -3, 9, 0, 1, -2, 2)
  fill(w, AIR, -2, 0, 1, 1, -1, 1)
  fill(w, AIR, 1, 9, 1, 1, 0, 0)
  fill(w, ROCK, 1, 9, 2, 2, 0, 0)
  fill(w, ROCK, 10, 12, 0, 0, -2, 2)
  put(w, w.box.at(0, 4, 0), SOURCE)
  const s = new Simulation(w)
  const rim = w.box.at(0, 2, 1)
  s.settle()
  assert.equal(s.bytes[rim], 0)
  for (const [x, k, wet] of [
    [10, ROCK, false],
    [10, AIR, false],
    [8, ROCK, true],
    [8, AIR, false],
  ] as const) {
    s.edit(w.box.at(x, 1, 0), k)
    s.settle()
    assert.equal(!!s.bytes[rim], wet)
    assert.deepEqual(s.bytes, flowBytes(s.world, solve(s.world)))
  }
})

test('two linked rooms share a leak until a dam separates them, roof or no roof', () => {
  for (const roof of [false, true]) {
    const w = world([-1, 48, -3], [12, 50, 3])
    w.kind.fill(ROCK)
    for (const start of [0, 6]) {
      fill(w, AIR, start, start + 4, 49, 49, -2, 2)
      fill(w, SOURCE, start, start + 4, 50, 50, -2, 2)
    }
    put(w, w.box.at(5, 49, 0), AIR)
    if (!roof) put(w, w.box.at(5, 50, 0), AIR)
    put(w, w.box.at(11, 48, 0), AIR) // The breach opens over a drop.
    put(w, w.box.at(12, 48, 0), AIR)
    const rim = w.box.at(-1, 50, 0)
    put(w, rim, AIR)
    const s = new Simulation(w)
    s.settle()
    assert.ok(s.bytes[rim])
    s.edit(w.box.at(11, 49, 0), AIR)
    s.settle()
    assert.equal(s.bytes[rim], 0)
    s.edit(w.box.at(5, 49, 0), ROCK)
    s.settle()
    assert.ok(s.bytes[rim])
  }
})

test('paused arrival cannot improve a wet tail until a later departure', () => {
  const w = world([14, 0, -1], [17, 1, 9])
  w.kind.fill(ROCK)
  fill(w, AIR, 16, 16, 1, 1, 0, 7)
  put(w, w.box.at(16, 1, 8), SOURCE)
  const start = new Simulation(w)
  start.settle()
  const tail = w.box.at(16, 1, 1),
    first = w.box.at(16, 1, 0)
  assert.equal(start.bytes[tail], 247)
  start.edit(w.box.at(15, 1, 0), SOURCE)
  const paused = new Set(['1,0'])
  assert.ok(start.wave({ paused }))
  assert.equal(decode(start.bytes[first]).remaining, 6)
  assert.equal(decode(start.bytes[tail]).remaining, 0)
  // The newly closed trough can gain support without gaining reach.
  assert.equal(start.bytes[tail], 255)
  const copy = Simulation.restore(start.checkpoint())
  assert.equal(copy.settle({ paused }), 0)
  assert.equal(copy.bytes[tail], 255)
  assert.ok(copy.wave())
  assert.equal(copy.bytes[tail], 250)
  copy.settle()
  assert.deepEqual(copy.bytes, flowBytes(start.world, solve(start.world)))
})

test('a wave commits both siblings or neither, including the offscreen flower', () => {
  for (const delayed of [false, true])
    for (const cancel of [false, true]) {
      const w = world([13, 0, 0], [18, 0, 0])
      const tap = w.box.at(15, 0, 0),
        east = w.box.at(16, 0, 0),
        west = w.box.at(14, 0, 0)
      put(w, tap, SOURCE)
      put(w, east, FLOWER)
      put(w, east + 1, FLOWER)
      const s = new Simulation(w)
      const paused = new Set(delayed ? ['1,0'] : [])
      const before = s.checkpoint()
      const wave = s.prepare({ paused, budget: 1 })
      wave.next()
      assert.equal(s.checkpoint(), before)
      if (cancel) s.edit(tap, AIR)
      let outcome = wave.next()
      while (!outcome.done) outcome = wave.next()
      assert.equal(outcome.value, !cancel)
      const copy = Simulation.restore(s.checkpoint())
      assert.equal(!!copy.bytes[west], !cancel)
      assert.equal(!!copy.bytes[east], !cancel)
      if (!cancel) copy.edit(tap, AIR)
      const end = Simulation.restore(copy.checkpoint())
      end.settle()
      assert.equal(end.world.kind[east], cancel ? FLOWER : AIR)
      assert.equal(end.world.kind[east + 1], FLOWER)
      assert.ok(end.bytes.every((b) => b === 0))
    }
})

test('coordinate limits are open exits and cannot create illegal siblings or owner keys', () => {
  for (const sign of [-1, 1])
    for (const axis of [0, 2]) {
      const end = sign * 1_000_000
      const p = (a: number): [number, number, number] => (axis === 0 ? [a, 0, 0] : [0, 0, a])
      const w = world(p(Math.min(end, end - sign)), p(Math.max(end, end - sign)))
      put(w, w.box.at(...p(end)), SOURCE)
      const s = new Simulation(w)
      assert.equal(s.waiting.length, 1)
      s.wave()
      const copy = Simulation.restore(s.checkpoint())
      assert.equal(copy.bytes[w.box.at(...p(end - sign))], 241)
      assert.deepEqual(copy.waiting, [])
      assert.throws(() => world(p(end + sign), p(end + sign)), /Outside world/)
    }
})

test('cold troughs retain all supported distances independently of the wall across a seam', () => {
  for (let d = 0; d <= 7; d++)
    for (const flag of [false, true])
      assert.deepEqual(decode(encode(7 - d, flag)), { remaining: 7 - d, supported: flag })
  for (const closed of [false, true]) {
    const w = world([11, 0, -1], [21, 0, 1])
    w.kind.fill(ROCK)
    fill(w, AIR, 13, closed ? 19 : 20, 0, 0, 0, 0)
    put(w, w.box.at(12, 0, 0), SOURCE)
    const s = new Simulation(w)
    s.settle()
    const saved = JSON.parse(s.checkpoint())
    // Only local bytes are needed for this surface interpolation.
    const at = (x: number) => saved.flow[w.box.at(x, 0, 0)]
    assert.notEqual(w.box.owner[w.box.at(15, 0, 0)], w.box.owner[w.box.at(16, 0, 0)])
    assert.equal(at(15), closed ? 251 : 243)
    assert.equal(at(16), closed ? 252 : 244)
    assert.equal(at(19), closed ? 255 : 247)
    const height = (surface(at(15)) + surface(at(16))) / 2
    assert.ok(Math.abs(height - (closed ? 0.88 : 0.63)) < 1e-12)
    assert.equal(Simulation.restore(s.checkpoint()).checkpoint(), s.checkpoint())
  }
})

test('contradictory settled imports are rejected, including missing water', () => {
  const w = world([-1, 0, -1], [1, 0, 1])
  w.kind.fill(ROCK)
  const p = w.box.at(0, 0, 0)
  put(w, p, AIR)
  const save = JSON.parse(new Simulation(w).checkpoint())
  save.flow[p] = 255
  assert.throws(() => Simulation.restore(JSON.stringify(save)), /Contradictory/)
  save.flow[p] = 0
  save.kind[p - 1] = SOURCE
  save.permits[p - 1] = 31
  assert.throws(() => Simulation.restore(JSON.stringify(save)), /Contradictory/)
})

test('replaying a source preserves its permissions, removing and replacing it arms all faces', () => {
  const w = world([0, 0, 0], [1, 0, 0])
  for (let mask = 0; mask <= ALL; mask++) {
    put(w, 0, SOURCE, mask)
    const s = new Simulation(w)
    const saved = s.checkpoint()
    s.edit(0, SOURCE)
    assert.equal(s.world.permits[0], mask)
    assert.equal(s.checkpoint(), saved)
    const copy = Simulation.restore(s.checkpoint())
    copy.settle()
    assert.equal(copy.bytes[1], mask & 1 ? 241 : 0)

    copy.edit(0, AIR)
    copy.edit(0, SOURCE)
    assert.equal(copy.world.permits[0], ALL)
    assert.ok(copy.wave())
    assert.equal(copy.bytes[1], 241)
    // Derived water occupies an air cell. Digging it still clears the flow.
    copy.edit(1, AIR)
    assert.equal(copy.bytes[1], 0)
    assert.ok(copy.wave())
    assert.equal(copy.bytes[1], 241)
  }
})

test('rechecking dormant air after reload cannot enable an unrelated tap', () => {
  const w = world([0, 0, 0], [3, 0, 0])
  put(w, 0, SOURCE, 0)
  put(w, 2, ROCK)
  const a = new Simulation(w)
  a.edit(2, ROCK)
  const b = Simulation.restore(a.checkpoint())
  assert.equal(b.settle(), 0)
  assert.equal(b.bytes[1], 0)
  b.edit(1, ROCK)
  b.edit(1, AIR)
  const copy = Simulation.restore(b.checkpoint())
  copy.settle()
  assert.equal(copy.bytes[1], 241)
})

test('a breach in the first of 65 chunks cancels the whole staged support change', () => {
  const w = world([0, 0, -1], [1039, 1, 1])
  w.kind.fill(ROCK)
  fill(w, AIR, 1, 1038, 0, 0, 0, 0)
  fill(w, SOURCE, 1, 1038, 1, 1, 0, 0)
  const s = new Simulation(w)
  const batch = s.prepare({ budget: 2000 })
  assert.equal(batch.next().done, false) // after solve, before publication
  s.edit(w.box.at(0, 0, 0), AIR)
  assert.deepEqual(batch.next(), { done: true, value: false })
  s.settle()
  const far = w.box.at(1038, 0, 0)
  assert.equal(s.bytes[far], 240)
  s.edit(w.box.at(0, 0, 0), ROCK)
  s.settle()
  assert.equal(s.bytes[far], 248)
})

test('partial checkpoints reject forged departures and omitted paused work', () => {
  const w = world([0, 0, 0], [8, 0, 0])
  put(w, 0, SOURCE)
  const s = new Simulation(w)
  s.wave()
  const bad = JSON.parse(s.checkpoint())
  bad.delivered[0] = 7 // A horizontal delivery from a tap cannot exceed six.
  assert.throws(() => Simulation.restore(JSON.stringify(bad)), /Unproven/)
  const omitted = JSON.parse(s.checkpoint())
  omitted.waiting = []
  omitted.delivered = null
  assert.throws(() => Simulation.restore(JSON.stringify(omitted)), /Contradictory/)
})

test('a live connection cannot give an old dormant neighbour permission', () => {
  const w = world([-1, 0, 0], [1, 0, 0])
  put(w, 0, SOURCE, 0)
  put(w, 2, SOURCE)
  const s = new Simulation(w)
  s.settle()
  assert.equal(s.bytes[1], 241)
  const copy = Simulation.restore(s.checkpoint())
  copy.edit(2, AIR)
  copy.settle()
  assert.equal(copy.bytes[1], 0)
})

test('parallel and corner inlets retain the same fully wet chamber', () => {
  for (const corner of [false, true]) {
    const w = world([-1, 0, -2], [6, 0, 2])
    w.kind.fill(ROCK)
    fill(w, AIR, 2, 5, 0, 0, -1, 1)
    for (const z of [-1, 1]) fill(w, AIR, 0, 1, 0, 0, z, z)
    put(w, w.box.at(0, 0, -1), SOURCE)
    if (corner) {
      put(w, w.box.at(0, 0, 1), ROCK)
      put(w, w.box.at(1, 0, 2), SOURCE)
    } else put(w, w.box.at(0, 0, 1), SOURCE)
    const f = compare(w)
    for (let x = 2; x <= 5; x++)
      for (let z = -1; z <= 1; z++) assert.equal(f.holds[w.box.at(x, 0, z)], 1)
  }
})

test('staggered falls on an open plane never carry an elevated stream', () => {
  const w = world([-9, 45, -8], [8, 51, 8])
  fill(w, ROCK, -9, 8, 45, 45, -8, 8)
  put(w, w.box.at(0, 51, 0), SOURCE)
  put(w, w.box.at(-1, 50, 0), SOURCE)
  const f = compare(w)
  for (let y = 46; y <= 50; y++) {
    assert.equal(f.holds[w.box.at(-1, y, 0)], 0)
    assert.equal(f.holds[w.box.at(0, y, 0)], 0)
    assert.equal(f.reach[w.box.at(1, y, 0)], y === 46 ? 6 : DRY)
  }
})

test('the second flower waits until its donor resumes and commits its own wave', () => {
  const w = world([14, 0, 0], [17, 0, 0])
  put(w, 1, SOURCE)
  put(w, 2, FLOWER)
  put(w, 3, FLOWER)
  const s = new Simulation(w)
  assert.equal(s.settle({ paused: new Set(['1,0']) }), 1)
  assert.equal(s.world.kind[2], AIR)
  assert.equal(s.world.kind[3], FLOWER)
  const resumed = Simulation.restore(s.checkpoint())
  resumed.wave()
  resumed.edit(1, AIR)
  assert.equal(resumed.world.kind[3], AIR)
  assert.equal(resumed.bytes[3], 0)
})

test('losing the bed under stacked sources withdraws the high stream until the bed returns', () => {
  const w = world([-10, 45, 5], [10, 51, 25])
  fill(w, ROCK, -10, 10, 45, 45, 5, 25)
  const bed = w.box.at(0, 49, 15)
  put(w, bed, ROCK)
  fill(w, SOURCE, 0, 0, 50, 51, 15, 15)
  const s = new Simulation(w)
  s.settle()
  const outlet = w.box.at(1, 51, 15)
  assert.equal(s.bytes[outlet], 241)
  s.edit(bed, AIR)
  const copy = Simulation.restore(s.checkpoint())
  copy.settle()
  assert.equal(copy.bytes[outlet], 0)
  assert.equal(copy.bytes[w.box.at(1, 46, 15)], 241)
  copy.edit(bed, ROCK)
  copy.settle()
  assert.equal(copy.bytes[outlet], 241)
})
