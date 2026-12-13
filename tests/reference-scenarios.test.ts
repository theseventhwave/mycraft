import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  world,
  put,
  AIR,
  ROCK,
  FLOWER,
  SOURCE,
  flowBytes,
  decode,
  type Point,
} from './reference/model.ts'
import { Simulation } from './reference/waves.ts'
import { crosscheck } from './reference/crosscheck.ts'
// The terrain adapter only supplies input blocks. No game water code is used.
import { Terrain, index, chunk, type Edit } from '../src/world.ts'
import { plant, WATER } from '../src/blocks.ts'

function terrain(min: Point, max: Point, seed = 'Lake150', edits: Edit[] = []) {
  const w = world(min, max)
  const generator = new Terrain(seed)
  const chunks = new Map<string, Uint8Array>()
  for (let y = min[1]; y <= max[1]; y++)
    for (let z = min[2]; z <= max[2]; z++)
      for (let x = min[0]; x <= max[0]; x++) {
        const p = w.box.at(x, y, z),
          k = w.box.owner[p]
        if (!chunks.has(k)) chunks.set(k, generator.generate(chunk(x), chunk(z), edits))
        const id = chunks.get(k)![index(x & 15, y, z & 15)]
        put(w, p, id === WATER ? SOURCE : plant(id) ? FLOWER : id ? ROCK : AIR, 0)
      }
  return w
}

function settled(s: Simulation) {
  s.settle()
  const f = crosscheck(s.world)
  assert.deepEqual(s.bytes, flowBytes(s.world, f))
  assert.deepEqual(s.waiting, [])
  return f
}

test('Lake150 repairs the deep and shallow 4×4 patches, including after a 13-cell underwater cut', () => {
  for (const [x0, z0] of [
    [-7, 6],
    [-12, 16],
  ]) {
    const w = terrain([x0 - 2, 0, z0 - 2], [x0 + 6, 21, z0 + 6])
    let s = new Simulation(w)
    if (x0 === -7) {
      for (let x = -7; x <= -3; x++)
        for (let z = 6; z <= 10; z++)
          if (Math.abs(x + 5) + Math.abs(z - 8) <= 2) {
            s.edit(w.box.at(x, 20, z), AIR)
            s.settle()
          }
      s = Simulation.restore(s.checkpoint())
      s.edit(w.box.at(-5, 21, 8), AIR)
      assert.equal(settled(s).reach[w.box.at(-5, 21, 8)], 6)
    }
    for (let x = x0; x < x0 + 4; x++)
      for (let z = z0; z < z0 + 4; z++) s.edit(w.box.at(x, 21, z), AIR)
    const f = settled(s)
    for (let x = x0; x < x0 + 4; x++)
      for (let z = z0; z < z0 + 4; z++) {
        const p = w.box.at(x, 21, z)
        assert.ok(f.reach[p] >= 0)
        assert.equal(f.holds[p], 1)
      }
  }
})

test('Lake150 excavated sand bed supports the surface across save and reload', () => {
  const w = terrain([-9, 0, 6], [0, 21, 14])
  const s = new Simulation(w)
  for (let x = -6; x <= -4; x++)
    for (let z = 9; z <= 11; z++) {
      s.edit(w.box.at(x, 18, z), AIR)
      s.settle()
    }
  const copy = Simulation.restore(s.checkpoint())
  copy.edit(w.box.at(-5, 21, 10), AIR)
  assert.equal(settled(copy).reach[w.box.at(-5, 21, 10)], 6)
})

test('the actual mountain tap wets just four neighbours and never floods past removal', () => {
  const w = terrain([-36, 50, -82], [-20, 60, -66])
  const s = new Simulation(w)
  const tap = w.box.at(-28, 59, -74)
  const original = w.kind.slice()
  s.edit(tap, SOURCE)
  s.wave()
  assert.equal(s.bytes.filter(Boolean).length, 4)
  s.edit(tap, AIR)
  const restored = Simulation.restore(s.checkpoint())
  settled(restored)
  assert.ok(restored.bytes.every((v) => v === 0))
  assert.deepEqual(restored.world.kind, original)
})

test('Waterworks starts dormant, overtops its basin after a checkpoint and drains when closed', () => {
  const { seed, edits } = JSON.parse(readFileSync('docs/playtest/waterworks.mycraft', 'utf8'))
  const w = terrain([-16, 0, -1], [21, 29, 31], seed, edits)
  const s = new Simulation(w)
  assert.equal(s.settle(), 0)
  const gate = w.box.at(0, 27, 15)
  s.edit(gate, AIR)
  s.wave()
  const copy = Simulation.restore(s.checkpoint())
  const f = settled(copy)
  assert.equal(f.reach[w.box.at(2, 25, 15)], 7)
  assert.ok(f.reach[w.box.at(5, 23, 17)] >= 0)
  // The sealed lower layer now carries the spill over the rim. Check that
  // the exterior of this terrain sample does not truncate the runoff.
  const bytes = copy.bytes
  assert.equal(bytes.filter(Boolean).length, 379)
  for (const p of w.box.order)
    if (bytes[p]) for (let d = 0; d < 4; d++) assert.ok(w.box.edges[5 * p + d] >= 0)
  copy.edit(gate, ROCK)
  settled(copy)
  assert.ok(copy.bytes.every((v) => v === 0))
  assert.deepEqual(copy.world.kind, w.kind)
})

function basin() {
  const w = world([-3, 47, 11], [3, 50, 17])
  w.kind.fill(ROCK)
  for (let x = -2; x <= 2; x++) for (let z = 12; z <= 16; z++) put(w, w.box.at(x, 50, z), SOURCE)
  return w
}

test('round 4 built pools repair the centre and feed both outlet depths across delayed owners', () => {
  for (const depth of [1, 2]) {
    const w = basin(),
      s = new Simulation(w)
    for (let y = 49; y >= 50 - depth; y--) {
      for (let x = -2; x <= 2; x++) for (let z = 12; z <= 16; z++) s.edit(w.box.at(x, y, z), AIR)
      settled(s)
      assert.equal(s.bytes[w.box.at(0, y, 14)], 248)
    }
    for (const p of [w.box.at(0, 50, 14), w.box.at(3, 50, 14)]) {
      const live = Simulation.restore(s.checkpoint())
      live.edit(p, AIR)
      const delayed = Simulation.restore(live.checkpoint())
      for (let tick = 0; tick < 2; tick++) delayed.wave({ paused: new Set(['-1,0']) })
      const resumed = Simulation.restore(delayed.checkpoint())
      settled(resumed)
      assert.equal(settled(live).reach[p], 6)
      assert.equal(live.checkpoint(), resumed.checkpoint())
    }
  }
})

test('adding a bottom spring to a filled trough preserves the upper reach', () => {
  const w = world([-1, 0, -1], [5, 2, 1])
  w.kind.fill(ROCK)
  for (let x = 0; x < 5; x++) for (let y = 0; y < 2; y++) put(w, w.box.at(x, y, 0), AIR)
  put(w, w.box.at(0, 2, 0), SOURCE)
  const s = new Simulation(w)
  for (let run = 0; run < 2; run++) {
    if (run === 1) s.edit(w.box.at(0, 0, 0), SOURCE)
    const f = settled(s)
    for (let x = 0; x < 5; x++) {
      assert.equal(f.reach[w.box.at(x, 0, 0)], 7)
      assert.equal(f.reach[w.box.at(x, 1, 0)], 7 - x)
    }
  }
})

test('the lip of an enclosed shaft overflows from either direct or lateral supply', () => {
  for (const lateral of [false, true]) {
    const w = world([-2, 0, -1], [2, 4, 1])
    w.kind.fill(ROCK)
    for (let y = 0; y <= 4; y++) put(w, w.box.at(0, y, 0), AIR)
    put(w, w.box.at(lateral ? -1 : 0, 4, 0), SOURCE)
    const outlet = w.box.at(1, 4, 0)
    put(w, outlet, AIR)
    const f = settled(new Simulation(w))
    assert.equal(f.reach[outlet], lateral ? 5 : 6)
  }
})

function trench(minZ = 14, maxY = 50) {
  const w = world([-12, 49, minZ], [12, maxY, 16])
  w.kind.fill(ROCK)
  for (let x = -11; x <= 11; x++) put(w, w.box.at(x, 50, 15), AIR)
  return w
}

test('closing the gate during wave three cancels the pending poppy arrival across a reload', () => {
  const w = trench(-2, 53)
  // A separate 12 × 16 curtain falls three steps. Its 192 offers put the
  // poppy on opposite sides of the slice boundary when donor order reverses.
  for (let x = -12; x < 0; x++)
    for (let z = -2; z <= 13; z++) {
      put(w, w.box.at(x, 53, z), SOURCE)
      for (let y = 50; y <= 52; y++) put(w, w.box.at(x, y, z), AIR)
    }
  const gate = w.box.at(-2, 50, 15),
    flower = w.box.at(0, 50, 15)
  put(w, gate, ROCK)
  put(w, flower, FLOWER)
  put(w, w.box.at(-3, 50, 15), SOURCE, 0)
  const s = new Simulation(w)
  s.edit(gate, AIR)
  s.wave()
  s.wave()
  assert.equal(s.bytes[flower - 1], 242)
  assert.equal(s.waiting.length, 194)
  assert.ok(s.waiting.some((e) => w.box.edges[e] === flower))
  const open = s.checkpoint()
  // Closing immediately provides the expected state after cancellation.
  s.edit(gate, ROCK)
  settled(s)
  assert.equal(s.world.kind[flower], FLOWER)

  const paused = new Set(['0,0']) // The poppy's owner can receive but cannot forward.
  for (const order of [w.box.order, [...w.box.order].reverse()]) {
    for (const budget of [1, 2, 191, 192, 193]) {
      const options = { paused, order, budget }
      // Interrupt once at the first full slice and once just before publication.
      for (const beforePublish of [false, true]) {
        const copy = Simulation.restore(open)
        const wave = copy.prepare(options)
        const slices = Math.floor(copy.waiting.length / budget)
        const yields = beforePublish ? slices + 1 : 1
        for (let i = 0; i < yields; i++) assert.equal(wave.next().done, false)
        assert.equal(copy.checkpoint(), open)
        copy.edit(gate, ROCK)
        assert.deepEqual(wave.next(), { done: true, value: false })
        settled(copy)
        assert.equal(copy.world.kind[flower], FLOWER)
        assert.equal(copy.checkpoint(), s.checkpoint())
      }

      // Let the exact same batch publish first. Closing cannot restore a washed plant.
      const live = Simulation.restore(open)
      assert.ok(live.wave(options))
      assert.equal(live.bytes[flower], 243)
      live.edit(gate, ROCK)
      settled(live)
      assert.equal(live.bytes[flower], 0)
      assert.equal(live.world.kind[flower], AIR)
    }
  }
})

test('the second supplier preserves the longer route without a dry frame', () => {
  const w = trench()
  const first = w.box.at(-3, 50, 15)
  put(w, first, SOURCE)
  put(w, w.box.at(5, 50, 15), SOURCE)
  const s = new Simulation(w)
  s.settle()
  s.edit(first, AIR)
  for (let x = -2; x <= 4; x++) assert.ok(s.bytes[w.box.at(x, 50, 15)])
  settled(s)
  assert.equal(decode(s.bytes[first + 1]).remaining, 0)
  assert.equal(s.bytes[first], 0)
})

test('the bend at a four-chunk corner refills all six downstream cells', () => {
  const w = world([-2, 49, 14], [7, 51, 17])
  w.kind.fill(ROCK)
  const fall = w.box.at(-1, 50, 15)
  put(w, fall, AIR)
  put(w, w.box.at(-1, 51, 15), SOURCE)
  for (let x = -1; x <= 6; x++) put(w, w.box.at(x, 50, 16), AIR)
  const s = new Simulation(w)
  s.wave()
  s.wave()
  s.edit(fall, AIR)
  const bend = w.box.at(-1, 50, 16)
  const first = w.box.at(0, 50, 16)
  const delayed = Simulation.restore(s.checkpoint())
  const paused = new Set([w.box.owner[bend]])
  for (let i = 0; i < 2; i++) {
    assert.ok(s.wave())
    assert.ok(delayed.wave({ paused }))
  }
  assert.equal(delayed.bytes[bend], 241)
  assert.equal(delayed.bytes[first], 0)
  assert.ok(s.wave())
  assert.equal(s.bytes[first], 242)
  assert.equal(delayed.wave({ paused }), false)
  assert.equal(delayed.bytes[first], 0)
  assert.ok(delayed.waiting.some((e) => Math.floor(e / 5) === bend && w.box.edges[e] === first))
  const copy = Simulation.restore(delayed.checkpoint())
  assert.equal(copy.wave({ paused }), false)
  assert.ok(copy.wave())
  assert.equal(copy.checkpoint(), s.checkpoint())
  settled(copy)
  settled(s)
  for (let x = 0; x <= 5; x++) assert.equal(copy.bytes[w.box.at(x, 50, 16)], 242 + x)
  assert.equal(s.checkpoint(), copy.checkpoint())
})
