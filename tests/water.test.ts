import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Water, type Cell, type WaterState } from '../src/water.ts'
import {
  AIR,
  FILLED,
  FLOW,
  POPPY,
  REACH,
  STONE,
  WATER,
  isFlow,
  isWater,
  solid,
  plant,
} from '../src/blocks.ts'
import {
  Changes,
  HEIGHT,
  LAYER,
  SIZE,
  Terrain,
  chunk,
  index,
  key,
  type Edit,
} from '../src/world.ts'
import { create, parseSave } from '../src/save.ts'
import { verifyWater } from '../src/water-import.ts'
import { mesh, MeshQueue, underwater } from '../src/mesh.ts'

// Exercise padded chunks with real generation, loading and edit snapshots.
class Rig {
  chunks = new Map<string, { cells: Uint8Array; original?: Uint8Array }>()
  terrain = new Terrain('Lake150')
  edits = new Changes()
  water: Water
  constructor(edits: Edit[] = [], pending?: WaterState) {
    this.water = new Water(pending)
    for (const edit of edits) this.edits.record(edit, true)
    for (const x of [-1, 0]) for (const z of [0, 1]) this.load(x, z)
  }
  load(x: number, z: number) {
    this.chunks.set(key(x, z), this.terrain.generateChunk(x, z, this.edits.forChunk(x, z)))
    this.water.loaded(x, z)
  }
  get(x: number, y: number, z: number) {
    return this.chunks.get(key(chunk(x), chunk(z)))!.cells[index(x & 15, y, z & 15)]
  }
  write([x, y, z, id]: Edit, base?: number) {
    const owner = this.chunks.get(key(chunk(x), chunk(z)))
    if (owner) owner.original ??= owner.cells.slice()
    this.edits.write([x, y, z, id], base ?? owner!.original![index(x & 15, y, z & 15)])
    for (let i = chunk(x - 1); i <= chunk(x + 1); i++)
      for (let j = chunk(z - 1); j <= chunk(z + 1); j++) {
        const c = this.chunks.get(key(i, j))
        if (c) {
          c.original ??= c.cells.slice()
          c.cells[index(x - i * SIZE, y, z - j * SIZE)] = id
        }
      }
  }
  set(x: number, y: number, z: number, id: number) {
    const before = this.get(x, y, z)
    this.write([x, y, z, id])
    this.water.changed(x, y, z, before, id)
  }
  tick(limit = Infinity) {
    return this.water.step(
      this.chunks,
      (cx, cz) => this.terrain.generateChunk(cx, cz, this.edits.forChunk(cx, cz)),
      (edit, base) => this.write(edit, base),
      limit,
    ).length
  }
  settle(limit = 200) {
    let n = 0
    while (this.water.active) {
      assert.ok(++n < limit, 'water should settle')
      this.tick()
    }
    return n
  }
  reload() {
    const save = parseSave(
      JSON.stringify({
        ...create('Water', 'Lake150'),
        edits: this.edits.snapshot(),
        version: 2,
        ...this.water.checkpoint(),
      }),
    )
    return new Rig(save.edits, save)
  }
}

test('a hole in a natural lake refills level, without waking the whole lake', () => {
  const r = new Rig()
  assert.equal(r.get(-5, 21, 8), WATER)
  const surface = () => mesh(r.chunks.get('-1,0')!.cells).pos
  const before = surface()
  r.set(-5, 21, 8, AIR)
  assert.equal(r.tick(), 1)
  assert.ok(isFlow(r.get(-5, 21, 8)))
  assert.deepEqual(surface(), before)
  assert.equal(r.settle(), 0)
  assert.equal(r.edits.snapshot().length, 1)
  assert.deepEqual(r.water.snapshot(), [])
  assert.equal(r.tick(), 0)
})

test('refilled underwater cells support a later lake surface repair', () => {
  const r = new Rig()
  for (const [x, z] of [
    [-6, 8],
    [-4, 8],
    [-5, 7],
    [-5, 9],
  ]) {
    r.set(x, 20, z, AIR)
    r.settle()
    assert.equal(r.get(x, 20, z), FILLED)
  }
  const loaded = r.reload()
  loaded.set(-5, 21, 8, AIR)
  loaded.settle()
  assert.equal(loaded.get(-5, 21, 8), FILLED + 1)
  assert.deepEqual(loaded.water.snapshot(), [])
})

function trench() {
  const r = new Rig()
  for (let x = -12; x <= 12; x++) {
    r.write([x, 49, 15, STONE])
    for (const z of [14, 16]) r.write([x, 50, z, STONE])
  }
  for (const x of [-12, 12]) r.write([x, 50, 15, STONE])
  return r
}

test('a seven-block stream crosses zero, respects dams and drains from either end', () => {
  const r = trench()
  r.set(-3, 50, 15, WATER)
  r.settle()
  for (let d = 1; d <= REACH; d++) assert.equal(r.get(-3 + d, 50, 15), FLOW + d)
  assert.equal(r.get(5, 50, 15), AIR)
  assert.equal(r.get(0, 50, 16), STONE)
  r.set(0, 50, 15, STONE)
  r.settle()
  assert.equal(r.get(-1, 50, 15), FILLED + 2)
  assert.equal(r.get(1, 50, 15), AIR)
  r.set(0, 50, 15, AIR)
  r.settle()
  assert.equal(r.get(1, 50, 15), FLOW + 4)
  r.set(7, 50, 15, WATER)
  r.settle()
  r.set(-3, 50, 15, AIR)
  r.settle()
  assert.equal(r.get(-1, 50, 15), AIR)
  assert.equal(r.get(0, 50, 15), FLOW + 7)
  assert.equal(r.get(7, 50, 15), WATER)
  r.set(7, 50, 15, AIR)
  r.settle()
  assert.ok(!r.edits.snapshot().some((e) => isWater(e[3])))
})

test('water waits for missing chunks and continues from a mid-flow backup', () => {
  const r = trench()
  r.chunks.delete('0,0')
  r.water.unloaded('0,0')
  r.set(-2, 50, 15, WATER)
  r.settle()
  assert.ok(r.water.snapshot().length)
  const backup = r.reload()
  r.load(0, 0)
  for (const world of [r, backup]) {
    world.settle()
    assert.equal(world.get(3, 50, 15), FLOW + 5)
    assert.equal(world.chunks.get('-1,0')!.cells[index(16, 50, 15)], FLOW + 2)
    assert.deepEqual(world.water.snapshot(), [])
  }
  assert.deepEqual(backup.edits.snapshot().sort(), r.edits.snapshot().sort())
  const settled = r.reload()
  assert.equal(settled.settle(), 0)
  settled.set(-2, 50, 15, AIR)
  settled.tick()
  const draining = settled.reload()
  draining.settle()
  assert.ok(!draining.edits.snapshot().some((e) => isWater(e[3])))
})

test('digging below a stream diverts it downwards, restoring support redirects it back', () => {
  const r = trench()
  r.set(-2, 50, 15, WATER)
  for (let x = -10; x <= 10; x++) for (let z = 5; z <= 25; z++) r.write([x, 45, z, STONE])
  r.settle()
  r.set(0, 49, 15, AIR)
  r.settle()
  assert.equal(r.get(1, 50, 15), AIR)
  assert.equal(r.get(0, 47, 15), FLOW)
  assert.equal(r.get(1, 47, 15), AIR)
  assert.equal(r.get(6, 46, 15), FLOW + 6)
  r.set(0, 49, 15, STONE)
  r.settle()
  assert.equal(r.get(1, 50, 15), FLOW + 3)
  assert.equal(r.get(0, 47, 15), AIR)
  assert.equal(r.get(6, 46, 15), AIR)
})

test('legacy builds stay dry on load, and save validation keeps flow out of the inventory', () => {
  const s = parseSave(readFileSync('docs/playtest/lodge.mycraft', 'utf8'))
  const r = new Rig(s.edits, s)
  assert.equal(r.settle(), 0)
  assert.deepEqual(r.edits.snapshot(), s.edits)
  assert.equal(solid(FLOW + 2), false)
  const read = (patch: object) => parseSave(JSON.stringify({ ...s, ...patch }))
  for (const water of [null, [[0, 0]], [[0, HEIGHT, 1]], [[1.5, 1, 1]], [[0, 5, 0, 5]]])
    assert.throws(() => read({ water }))
  assert.throws(() => read({ bar: s.bar.map(() => FLOW) }))
  assert.throws(() => read({ edits: [[0, 1, 0, FLOW + REACH + 1]] }))
})

test('a large lake has bounded work, then no scheduled updates', () => {
  const water = new Water()
  const chunks = new Map<string, { cells: Uint8Array }>()
  for (let x = -5; x < 5; x++)
    for (let z = -5; z < 5; z++) {
      const cells = new Uint8Array(HEIGHT * LAYER)
      cells.fill(WATER, 0, 22 * LAYER)
      chunks.set(key(x, z), { cells })
      water.loaded(x, z)
    }
  for (let x = -24; x < 24; x += 2)
    for (let z = -24; z < 24; z += 2) {
      chunks.get(key(chunk(x), chunk(z)))!.cells[index(x & 15, 21, z & 15)] = AIR
      water.changed(x, 21, z, WATER, AIR)
    }
  let ticks = 0,
    count = 0
  while (water.active) {
    assert.ok(++ticks < 100)
    const writes = water.step(
      chunks,
      () => assert.fail('Unexpected remote read'),
      () => {},
      4096,
    )
    // Preparation is bounded. The complete wave publishes in one turn.
    if (water.busy) assert.equal(writes.length, 0)
    else assert.equal(writes.length, 576)
    for (const [x, y, z, id] of writes) {
      chunks.get(key(chunk(x), chunk(z)))!.cells[index(x & 15, y, z & 15)] = id
      count++
    }
  }
  assert.ok(ticks > 1)
  assert.equal(count, 576)
  assert.deepEqual(water.snapshot(), [])
})

test('digging out a sand bank opens a trench from the lake, replacing it drains the trench', () => {
  const r = new Rig()
  // The Lake150 shore runs across x = 0 at this point.
  assert.equal(r.get(-1, 21, 11), WATER)
  for (let x = 0; x <= 9; x++) {
    r.write([x, 20, 11, STONE])
    r.write([x, 21, 10, STONE])
    r.write([x, 21, 12, STONE])
    r.write([x, 21, 11, STONE])
  }
  for (let x = 0; x < 9; x++) r.set(x, 21, 11, AIR)
  r.settle()
  assert.equal(r.get(6, 21, 11), FLOW + REACH)
  assert.equal(r.get(7, 21, 11), AIR)
  const bank = r.chunks.get('0,0')!
  assert.equal(underwater(bank.cells, 6.5, 21.6, 11.5), false)
  assert.equal(underwater(bank.cells, 6.5, 21.2, 11.5), true)
  r.set(0, 21, 11, STONE)
  r.settle()
  assert.equal(r.get(-1, 21, 11), WATER)
  for (let x = 1; x < 9; x++) assert.equal(r.get(x, 21, 11), AIR)
})

test('clicks promote affected meshes within the shared two-chunk frame budget', () => {
  const dirty = new MeshQueue()
  for (let x = 0; x < 13; x++) dirty.add(key(x, 0), false)
  const frame = () => {
    const rebuilt: string[] = []
    dirty.rebuild((k) => rebuilt.push(k))
    return rebuilt
  }
  assert.deepEqual(frame(), ['0,0', '1,0'])
  dirty.add('11,0', true)
  dirty.add('12,0', true)
  dirty.add('12,0', false)
  dirty.add('13,0', true)
  dirty.delete('3,0')
  assert.deepEqual(frame(), ['11,0', '12,0'])
  assert.deepEqual(frame(), ['13,0', '2,0'])
  assert.deepEqual(
    [...frame(), ...frame(), ...frame(), ...frame()],
    ['4,0', '5,0', '6,0', '7,0', '8,0', '9,0', '10,0'],
  )
  assert.deepEqual(frame(), [])
})

test('250,000 distant pending cells cost no local ticks or idle save writes', () => {
  const remote: Cell[] = Array.from({ length: 250000 }, (_, i) => [
    500 + (i % 500),
    24,
    500 + Math.floor(i / 500),
  ])
  const r = new Rig([], { water: remote })
  assert.equal(r.water.active, false)
  assert.equal(r.water.pending().chunks.size, 0)
  r.set(-5, 21, 8, AIR)
  const saving = r.water.pending()
  assert.deepEqual(saving.operations, [[-5, 21, 8, WATER, AIR]])
  assert.equal(saving.chunks.size, 0)
  assert.equal(r.settle(), 1)
  assert.equal(r.get(-5, 21, 8), FILLED + 1)
  saving.committed()
  const drained = r.water.pending()
  assert.deepEqual([...drained.channels.keys()], ['-1,0'])
  assert.deepEqual(drained.operations, [])
  assert.equal(drained.chunks.size, 0)
  drained.committed()
  assert.equal(r.water.pending().chunks.size, 0)
  assert.equal(r.water.snapshot().length, remote.length)
  r.load(31, 31)
  assert.equal(r.water.active, true)
  r.water.unloaded('31,31')
  assert.equal(r.water.active, false)
  assert.equal(r.water.pending().chunks.size, 0)
  r.load(31, 31)
  assert.equal(r.settle(), 1)
  assert.equal(r.water.snapshot().length, remote.length - 144)
})

test('drainage prunes generated air on both sides of a seam and persists empty chunks', () => {
  const r = new Rig()
  r.set(0, 60, 15, WATER)
  const copy = r.reload()
  const inFlight = copy.edits.pending()
  copy.set(0, 60, 15, AIR)
  inFlight.committed()
  assert.deepEqual(copy.edits.snapshot(), [])
  for (const x of [-1, 0]) for (const z of [0, 1]) assert.deepEqual(copy.edits.forChunk(x, z), [])
  assert.deepEqual([...copy.edits.pending().chunks], [['0,0', []]])
  // A channel cut into actual ground must stay open after drying out.
  copy.write([0, 20, 15, FLOW])
  copy.write([0, 20, 15, AIR])
  assert.deepEqual(copy.edits.snapshot(), [[0, 20, 15, AIR]])
})

test('roof edits above the Lake150 mountain stream leave no backlog or delayed waves', () => {
  const r = new Rig()
  for (let x = -8; x <= 4; x++) for (let z = -11; z <= 1; z++) r.load(x, z)
  r.set(-28, 59, -74, WATER)
  r.settle(3000)
  assert.ok(isFlow(r.get(-27, 59, -74)))
  const before = r.water.checkpoint()
  // A separate new waterfall must advance even while the player builds.
  r.set(8, 79, 8, WATER)
  for (let i = 0; i < 10; i++) {
    r.set(-27, 60, -74, i % 2 ? AIR : STONE)
    r.tick(4096)
    assert.ok(!r.water.busy)
    assert.equal(r.get(8, 78 - i, 8), FLOW)
  }
  r.set(8, 79, 8, AIR)
  r.tick(4096)
  assert.deepEqual(r.water.checkpoint(), before)
})

test('the Lake150 mountain drains without thousands of redundant air edits', () => {
  const r = new Rig()
  for (let x = -8; x <= 4; x++) for (let z = -11; z <= 1; z++) r.load(x, z)
  r.set(-28, 59, -74, WATER)
  r.settle(3000)
  assert.ok(r.edits.snapshot().length > 10000)
  r.set(-28, 59, -74, AIR)
  r.settle(3000)
  assert.deepEqual(r.water.snapshot(), [])
  const remaining = r.edits.snapshot()
  assert.ok(remaining.length > 0)
  for (const [x, y, z, id] of remaining) {
    const base = r.chunks.get(key(chunk(x), chunk(z)))!.original!
    assert.equal(id, AIR)
    assert.ok(plant(base[index(x & 15, y, z & 15)]))
  }
})

test('a one-tick mountain source cannot flood after removal or wash away plants', () => {
  const r = new Rig()
  for (let x = -8; x <= 4; x++) for (let z = -11; z <= 1; z++) r.load(x, z)
  r.set(-28, 59, -74, WATER)
  assert.equal(r.tick(), 4)
  r.set(-28, 59, -74, AIR)
  assert.equal(r.tick(), 4)
  assert.deepEqual(r.edits.snapshot(), [])
  assert.equal(r.settle(), 0)
  assert.deepEqual(r.water.snapshot(), [])
})

function closeGate() {
  const r = trench()
  r.write([-3, 50, 15, WATER])
  r.write([-2, 50, 15, STONE])
  r.write([0, 50, 15, POPPY])
  r.set(-2, 50, 15, AIR)
  r.tick()
  r.tick()
  assert.equal(r.get(-1, 50, 15), FLOW + 2)
  r.set(-2, 50, 15, STONE)
  return r
}

test('a closed gate protects the poppy across reload and delayed chunks', () => {
  const live = closeGate()
  const restored = live.reload()
  const delayed = live.reload()
  delayed.water.unloaded('0,0')
  delayed.chunks.delete('0,0')
  delayed.tick()
  delayed.load(0, 0)
  for (const r of [live, restored, delayed]) {
    r.settle()
    assert.equal(r.get(-1, 50, 15), AIR)
    assert.equal(r.get(0, 50, 15), POPPY)
    assert.deepEqual(r.edits.snapshot().sort(), live.edits.snapshot().sort())
    assert.deepEqual(r.water.snapshot(), [])
  }
})

test('closing a gate one yield before wave three commits preserves the flower across reload', () => {
  function prepare() {
    const r = trench()
    r.write([-3, 50, 15, WATER])
    r.write([-2, 50, 15, STONE])
    r.write([0, 50, 15, POPPY])
    r.set(-2, 50, 15, AIR)
    // 192 unrelated falling streams keep wave three busy across slices.
    for (let x = -16; x < 0; x++) for (let z = 0; z < 12; z++) r.set(x, 79, z, WATER)
    r.tick()
    r.tick()
    assert.equal(r.get(-1, 50, 15), FLOW + 2)
    assert.equal(r.get(0, 50, 15), POPPY)
    r.water.unloaded('0,0')
    r.chunks.delete('0,0')
    return r
  }
  const control = prepare()
  let yields = 0
  while (!control.tick(1)) assert.ok(++yields < 50000 && control.water.busy)
  assert.ok(yields > 192)
  control.load(0, 0)
  assert.equal(control.get(0, 50, 15), FLOW + 3)

  for (const limit of [191, 192, 193, yields]) {
    const r = prepare()
    assert.equal(r.tick(limit), 0)
    assert.ok(r.water.busy)
    r.set(-2, 50, 15, STONE)
    const copy = r.reload()
    copy.tick()
    assert.equal(copy.get(-1, 50, 15), AIR)
    assert.equal(copy.get(0, 50, 15), POPPY)
    assert.equal(copy.get(-1, 76, 0), FLOW)
  }
})

test('an interrupted publication neither washes a poppy nor loses a sibling across a seam', () => {
  for (const cancel of [true, false]) {
    const r = trench()
    r.write([0, 50, 15, POPPY])
    r.write([1, 50, 15, POPPY])
    r.set(-1, 50, 15, WATER)
    r.water.unloaded('0,0')
    r.chunks.delete('0,0')
    const before = r.water.checkpoint()
    assert.equal(r.tick(1), 0)
    assert.ok(r.water.busy)
    assert.deepEqual(r.water.checkpoint(), before)
    if (!cancel) {
      assert.equal(r.tick(), 2)
      assert.equal(r.get(-2, 50, 15), FLOW + 1)
      assert.equal(r.chunks.get('-1,0')!.cells[index(16, 50, 15)], FLOW + 1)
    }
    r.set(-1, 50, 15, AIR)
    const copy = r.reload()
    for (const run of [r, copy]) {
      run.settle()
      run.load(0, 0)
      run.settle()
      assert.equal(run.get(0, 50, 15), cancel ? POPPY : AIR)
      assert.equal(run.get(1, 50, 15), POPPY)
    }
  }
})

test('a longer independent route keeps supplying a stream without a dry frame', () => {
  const r = trench()
  r.set(-3, 50, 15, WATER)
  r.set(5, 50, 15, WATER)
  r.settle()
  r.set(-3, 50, 15, AIR)
  for (let n = 0; r.water.active; n++) {
    assert.ok(n < 40)
    r.tick()
    for (let x = -2; x < 5; x++) assert.ok(isFlow(r.get(x, 50, 15)))
  }
  assert.equal(r.get(-2, 50, 15), FLOW + 7)
  assert.equal(r.get(-3, 50, 15), AIR)
})

test('deep lake repairs survive a reload with no original sources on the repaired layer', () => {
  const r = new Rig()
  for (let x = -7; x <= -3; x++)
    for (let z = 6; z <= 10; z++) {
      if (Math.abs(x + 5) + Math.abs(z - 8) > 2) continue
      r.set(x, 20, z, AIR)
      r.settle()
    }
  const copy = r.reload()
  copy.set(-5, 21, 8, AIR)
  copy.settle()
  assert.ok(isFlow(copy.get(-5, 21, 8)))
  assert.deepEqual(copy.water.snapshot(), [])
})

test('two staggered floating sources fall to the bed before spreading', () => {
  const r = new Rig()
  for (let x = -10; x <= 10; x++) for (let z = 5; z <= 25; z++) r.write([x, 45, z, STONE])
  r.set(0, 51, 15, WATER)
  r.set(-1, 50, 15, WATER)
  r.settle()
  assert.equal(r.get(1, 51, 15), AIR)
  assert.equal(r.get(-1, 51, 15), AIR)
  assert.equal(r.get(0, 50, 15), FLOW)
  assert.equal(r.get(1, 46, 15), FLOW + 1)
  r.set(0, 51, 15, AIR)
  r.settle()
  assert.equal(r.get(0, 50, 15), AIR)
  assert.equal(r.get(1, 46, 15), FLOW + 2)
})

test('repairing a 4 x 4 surface patch leaves the original lake mesh level', () => {
  const r = new Rig()
  const surface = () => mesh(r.chunks.get('-1,0')!.cells).pos
  const before = surface()
  for (let x = -7; x <= -4; x++)
    for (let z = 6; z <= 9; z++) {
      r.set(x, 21, z, AIR)
      r.settle()
    }
  assert.deepEqual(surface(), before)
})

test('underwater fog follows the stream triangles on either side of a chunk seam', () => {
  const r = trench()
  r.set(-7, 50, 15, WATER)
  r.settle()
  const a = r.chunks.get('0,0')!.cells
  assert.equal(r.get(0, 50, 15), FLOW + 7)
  for (const u of [0.1, 0.9])
    for (const v of [0.1, 0.9]) {
      const top = 50.38 - 0.1 * u
      assert.equal(underwater(a, u, 50.6, 15 + v), false)
      assert.equal(underwater(a, u, top - 0.001, 15 + v), true)
      assert.equal(underwater(a, u, top + 0.001, 15 + v), false)
    }
  assert.equal(underwater(r.chunks.get('-1,0')!.cells, -0.01, 50.37, 15.5), true)
  assert.equal(underwater(a, 1.1, 50.01, 15.5), false)
  assert.equal(underwater(a, 0.1, 80.01, 15.5), false)
})

test('losing a bed stops spreading from the whole stack, even across a reload', () => {
  const r = new Rig()
  for (let x = -10; x <= 10; x++) for (let z = 5; z <= 25; z++) r.write([x, 45, z, STONE])
  r.write([0, 49, 15, STONE])
  r.set(0, 50, 15, WATER)
  r.set(0, 51, 15, WATER)
  r.settle()
  assert.equal(r.get(1, 51, 15), FLOW + 1)
  r.set(0, 49, 15, AIR)
  const copy = r.reload()
  copy.settle()
  assert.equal(copy.get(1, 51, 15), AIR)
  assert.equal(copy.get(1, 46, 15), FLOW + 1)
  copy.set(0, 49, 15, STONE)
  copy.settle()
  assert.equal(copy.get(1, 51, 15), FLOW + 1)
})

test('an offscreen gate retracts invalid deliveries but new departures wait for the owner', () => {
  for (const reopen of [false, true]) {
    const r = closeGate()
    if (reopen) r.set(-2, 50, 15, AIR)
    r.water.unloaded('-1,0')
    r.chunks.delete('-1,0')
    r.settle()
    assert.equal(r.get(0, 50, 15), POPPY)
    assert.equal(r.water.snapshot().length > 0, reopen)
    r.load(-1, 0)
    r.settle()
    assert.equal(r.get(0, 50, 15), reopen ? FLOW + 3 : POPPY)
  }
})

test('fog interpolates a non-planar top using the exact diagonal from the mesh', () => {
  const a = new Uint8Array(HEIGHT * LAYER)
  a[index(4, 10, 4)] = FLOW + 7
  a[index(5, 10, 5)] = WATER
  // Only (+x,+z) is high. The opposite triangle stays flat at 0.28.
  assert.equal(underwater(a, 4.3, 10.29, 4.6), false)
  assert.equal(underwater(a, 4.7, 10.57, 4.8), true)
  assert.equal(underwater(a, 4.7, 10.59, 4.8), false)
  a[index(4, 11, 4)] = WATER
  assert.equal(underwater(a, 4.3, 10.99, 4.6), true)
})

test('a paused bend relays a restored supply even when its own level stays the same', () => {
  const live = new Rig()
  for (let x = -2; x <= 7; x++)
    for (let z = 14; z <= 17; z++) {
      live.write([x, 49, z, STONE])
      if (!((z === 16 && x >= -1 && x < 7) || (x === -1 && z === 15))) live.write([x, 50, z, STONE])
    }
  live.set(-1, 51, 15, WATER)
  live.tick()
  live.tick()
  assert.equal(live.get(-1, 50, 16), FLOW + 1)
  live.set(-1, 50, 15, AIR)
  const restored = live.reload()
  const delayed = live.reload()
  delayed.water.unloaded('-1,1')
  delayed.chunks.delete('-1,1')
  delayed.tick()
  delayed.load(-1, 1)
  for (const r of [live, restored, delayed, delayed.reload()]) {
    r.settle()
    for (let x = 0; x <= 5; x++) assert.equal(r.get(x, 50, 16), FLOW + 2 + x)
    assert.equal(r.get(6, 50, 16), AIR)
    assert.deepEqual(r.edits.snapshot().sort(), live.edits.snapshot().sort())
    assert.deepEqual(r.water.snapshot(), [])
  }
})

test('excavated lake beds support repairs after saving and reloading', () => {
  const r = new Rig()
  for (let x = -6; x <= -4; x++)
    for (let z = 9; z <= 11; z++) {
      r.set(x, 18, z, AIR)
      r.settle()
    }
  const copy = r.reload()
  copy.set(-5, 21, 10, AIR)
  copy.settle()
  assert.equal(copy.get(-5, 21, 10), FILLED + 1)
  assert.equal(copy.get(-5, 18, 10), FILLED)
  assert.deepEqual(copy.water.snapshot(), [])
})

test('a repaired one-block-deep lake keeps its surface and fog level over sand', () => {
  const r = new Rig()
  const before = mesh(r.chunks.get('-1,1')!.cells).pos
  for (let x = -12; x <= -9; x++)
    for (let z = 16; z <= 19; z++) {
      r.set(x, 21, z, AIR)
      r.settle()
    }
  for (const world of [r, r.reload()]) {
    const { cells } = world.chunks.get('-1,1')!
    assert.equal(underwater(cells, -10, 21.8, 18), true)
    assert.equal(underwater(cells, -10, 21.89, 18), false)
    assert.deepEqual(mesh(cells).pos, before)
  }
})

test('a large patch refills after removing both the underwater layer and the surface', () => {
  const lake = new Rig()
  const surface = mesh(lake.chunks.get('-1,0')!.cells).pos
  for (let x = -7; x <= -3; x++)
    for (let z = 6; z <= 10; z++)
      if (Math.abs(x + 5) + Math.abs(z - 8) <= 2) lake.set(x, 20, z, AIR)
  lake.settle()
  const copy = lake.reload()
  for (let x = -7; x <= -4; x++) for (let z = 6; z <= 9; z++) copy.set(x, 21, z, AIR)
  copy.settle()
  const { cells } = copy.chunks.get('-1,0')!
  assert.deepEqual(mesh(cells).pos, surface)
  assert.deepEqual(copy.water.snapshot(), [])
})

test('a player-built basin fills over its bed but drains through an open floor', () => {
  const r = new Rig()
  for (let x = -2; x <= 2; x++)
    for (let z = 12; z <= 16; z++) {
      r.write([x, 48, z, STONE])
      r.write([x, 49, z, STONE])
      r.write([x, 50, z, Math.abs(x) === 2 || Math.abs(z - 14) === 2 ? STONE : WATER])
    }
  for (let x = -1; x <= 1; x++) for (let z = 13; z <= 15; z++) r.set(x, 49, z, AIR)
  r.settle()
  assert.equal(r.get(0, 49, 14), FILLED)
  r.set(0, 48, 14, AIR)
  r.tick()
  assert.equal(r.get(0, 49, 14), FLOW)
  r.set(0, 48, 14, STONE)
  r.settle()
  assert.equal(r.get(0, 49, 14), FILLED)
})

test('offscreen supply reuses terrain and drops stale padding on a border edit', () => {
  // A U-shaped stream with both ends in chunk (0,0) and a bend in (-1,0).
  const r = new Rig()
  for (let x = -2; x <= 1; x++)
    for (let z = 9; z <= 13; z++) {
      r.write([x, 49, z, STONE])
      if (x === -2 || x === 1 || z === 9 || z === 13 || (x === 0 && z === 11))
        r.write([x, 50, z, STONE])
    }
  r.set(0, 50, 10, WATER)
  r.settle()
  assert.equal(r.get(0, 50, 12), FILLED + 4)
  r.water.unloaded('-1,0')
  r.chunks.delete('-1,0')
  let reads = 0
  const generate = r.terrain.generateChunk.bind(r.terrain)
  r.terrain.generateChunk = (...args) => {
    reads++
    return generate(...args)
  }
  for (let i = 0; i < 20; i++) {
    r.set(1, 50, 12, i % 2 ? STONE : 7)
    r.settle()
    assert.equal(r.get(0, 50, 12), FILLED + 4)
  }
  assert.equal(reads, 1)
  r.set(0, 50, 10, AIR)
  r.tick()
  assert.equal(r.get(0, 50, 12), AIR)
  assert.equal(reads, 2)
  // The entire component drains in the same publication.
  r.settle()
  assert.equal(reads, 2)
  r.load(-1, 0)
  r.settle()
  assert.deepEqual(r.water.snapshot(), [])
})

test('a long stepped stream can keep flowing from evicted chunks without regenerating them', () => {
  const r = new Rig()
  for (let cx = 0; cx <= 12; cx++) r.load(cx, 0)
  for (let x = -1; x <= 200; x++) {
    const floor = 78 - Math.floor(Math.max(x, 0) / 5)
    r.write([x, floor, 8, STONE])
    for (const z of [7, 9])
      for (let y = floor + 1; y <= Math.min(79, floor + 2); y++) r.write([x, y, z, STONE])
  }
  r.write([-1, 79, 8, STONE])
  r.write([200, 39, 8, STONE])
  r.write([200, 40, 8, STONE])
  r.set(0, 79, 8, WATER)
  for (let i = 0; !isWater(r.get(175, 44, 8)); i++) {
    assert.ok(i < 300)
    r.tick()
  }
  for (let cx = 0; cx < 9; cx++) {
    const k = key(cx, 0)
    r.water.unloaded(k, r.chunks.get(k)!.cells)
    r.chunks.delete(k)
  }
  r.terrain.generateChunk = () => assert.fail('An unchanged upstream chunk was regenerated')
  r.settle()
  // The last sealed step retains water, allowing a second fall at 197.
  assert.equal(r.get(197, 40, 8), FILLED)
  assert.equal(r.get(199, 40, 8), FILLED + 2)
  assert.deepEqual(r.water.snapshot(), [])
})

test('round 4: both depths repair a saved hole and feed an outlet regardless of load order', () => {
  for (const depth of [1, 2]) {
    const pool = new Rig()
    for (let x = -3; x <= 3; x++)
      for (let z = 11; z <= 17; z++) {
        for (let y = 47; y <= 49; y++) pool.write([x, y, z, STONE])
        pool.write([x, 50, z, Math.abs(x) === 3 || Math.abs(z - 14) === 3 ? STONE : WATER])
      }
    for (let y = 49; y >= 50 - depth; y--) {
      for (let x = -2; x <= 2; x++) for (let z = 12; z <= 16; z++) pool.set(x, y, z, AIR)
      pool.settle()
      assert.equal(pool.get(0, y, 14), FILLED)
    }
    for (const x of [0, 3]) {
      const live = pool.reload()
      live.set(x, 50, 14, AIR)
      const delayed = live.reload()
      delayed.chunks.delete('-1,0')
      delayed.water.unloaded('-1,0')
      delayed.tick()
      delayed.tick()
      delayed.load(-1, 0)
      for (const r of [live, delayed]) {
        r.settle()
        assert.equal(r.get(x, 50, 14), x === 0 ? FILLED + 1 : FLOW + 1)
        assert.equal(r.get(0, 49, 14), FILLED)
      }
      assert.deepEqual(delayed.edits.snapshot().sort(), live.edits.snapshot().sort())
      assert.deepEqual(
        delayed.water.checkpoint().channels.sort(),
        live.water.checkpoint().channels.sort(),
      )
    }
  }
})

test('a distant wall changes the first cold mesh and fog on both sides of a seam', () => {
  const r = new Rig()
  r.load(1, 0)
  for (let x = 11; x <= 20; x++) {
    r.write([x, 49, 8, STONE])
    for (const z of [7, 9]) r.write([x, 50, z, STONE])
  }
  r.write([11, 50, 8, STONE])
  r.write([20, 50, 8, STONE])
  r.set(12, 50, 8, WATER)
  for (const closed of [true, false]) {
    if (!closed) r.set(20, 50, 8, AIR)
    r.settle()
    const cold = r.reload()
    assert.equal(cold.water.active, false)
    for (const cx of [0, 1]) {
      if (cx) cold.load(cx, 0)
      const cells = cold.chunks.get(key(cx, 0))!.cells
      assert.equal(cells[index(15 - cx * 16, 50, 8)], closed ? 251 : 243)
      assert.equal(cells[index(16 - cx * 16, 50, 8)], closed ? 252 : 244)
      assert.equal(underwater(cells, cx ? 16.01 : 15.99, 50.8, 8.5), closed)
      const vertices = mesh(cells).pos
      let corners = 0
      for (let i = 0; i < vertices.length; i += 3) {
        if (
          vertices[i] !== 16 - cx * 16 ||
          vertices[i + 2] !== 8 ||
          vertices[i + 1] <= 50 ||
          vertices[i + 1] >= 51
        )
          continue
        assert.ok(Math.abs(vertices[i + 1] - (closed ? 50.88 : 50.68)) < 0.00001)
        corners++
      }
      assert.ok(corners > 0)
    }
  }
})

test('interleaved mid-flow exports round-trip using one terrain generation per chunk', () => {
  const r = new Rig()
  for (let x = -4; x <= 4; x++)
    for (let z = -4; z <= 4; z++) {
      r.load(x, z)
      r.set(16 * x + 8, 79, 16 * z + 8, WATER)
    }
  for (let i = 0; i < 10; i++) r.tick()
  const copy = r.reload()
  assert.deepEqual(copy.water.checkpoint(), r.water.checkpoint())
  const save = {
    ...create('Water', 'Lake150'),
    version: 2 as const,
    edits: r.edits.snapshot(),
    ...r.water.checkpoint(),
  }
  verifyWater(save, 81)
  assert.throws(() => verifyWater(save, 80), /Too many water terrain reads/)
  save.edits.sort((a, b) => a[0] - b[0] || a[2] - b[2])
  save.channels.reverse()
  verifyWater(save, 81)
  for (let x = -4; x <= 4; x++) for (let z = -4; z <= 4; z++) copy.load(x, z)
  assert.equal(r.tick(), 81)
  assert.equal(copy.tick(), 81)
  assert.deepEqual(copy.water.checkpoint(), r.water.checkpoint())
  assert.deepEqual(copy.edits.snapshot(), r.edits.snapshot())
})

test('cold rim reads check the frame deadline before preparing more donors', (t) => {
  const r = new Rig()
  for (let x = -10; x <= 10; x++)
    for (let z = -10; z <= 10; z++) if (x * x + z * z <= 100) r.load(x, z)
  const water: Cell[] = [],
    channels: Edit[] = []
  for (let cx = -9; cx <= 9; cx++)
    for (const sign of [-1, 1]) {
      const cz = sign * Math.floor(Math.sqrt(100 - cx * cx))
      const x = 16 * cx + 8,
        z = 16 * cz + (sign > 0 ? 15 : 0)
      r.write([x, 69, z, STONE])
      r.write([x, 70, z, WATER])
      water.push([x, 70, z])
      channels.push([x, 70, z, 31])
    }
  const setup = () => {
    const w = new Water({ water, channels })
    for (const k of r.chunks.keys()) {
      const [x, z] = k.split(',').map(Number)
      w.loaded(x, z)
    }
    return w
  }
  // Deterministic clock. The first cold read uses up the whole frame.
  let now = 0,
    calls = 0
  t.mock.method(performance, 'now', () => now)
  const read = (x: number, z: number) => {
    calls++
    now += 3
    return r.terrain.generateChunk(x, z, r.edits.forChunk(x, z))
  }
  const w = setup(),
    writes: Edit[] = []
  const step = () => w.step(r.chunks, read, (e) => writes.push(e), 4096, now + 3)
  const initial = w.checkpoint()
  assert.deepEqual(step(), [])
  assert.equal(calls, 1)
  assert.ok(w.busy)
  for (let i = 0; w.busy; i++) {
    assert.ok(i < 150)
    assert.deepEqual(writes, [])
    assert.deepEqual(w.checkpoint(), initial)
    step()
  }
  const control = setup()
  assert.ok(writes.length > 0)
  assert.deepEqual(
    writes,
    control.step(r.chunks, read, () => {}),
  )
  assert.deepEqual(w.checkpoint(), control.checkpoint())
})

test('water import rejects contradictory surfaces, permissions, queued edits and illegal bytes', () => {
  const base = {
    ...create('Water', 'Lake150'),
    version: 2,
    water: [],
    channels: [],
    operations: [],
  }
  const read = (patch: object) => parseSave(JSON.stringify({ ...base, ...patch }))
  assert.throws(() => read({ edits: [[0, 50, 0, 255]] }))
  assert.throws(() => read({ edits: [[0, 50, 0, WATER]], channels: [[0, 50, 0, 31]] }))
  assert.throws(() =>
    read({
      edits: [[0, 50, 0, WATER]],
      channels: [[0, 50, 0, 31 | (7 << 5)]],
      water: [[0, 50, 0]],
    }),
  )
  assert.throws(() => read({ channels: [[0, 50, 0, 31]] }))
  assert.throws(() => read({ operations: [[0, 50, 0, AIR, STONE]] }))
  assert.throws(() => read({ edits: [[0, 50, 0, 239]] }))
  assert.throws(() => read({ bar: base.bar.map(() => 255) }))
  // A fabricated downward delivery cannot hide a missing waterfall.
  assert.throws(() => read({ edits: [[0, 50, 0, WATER]], channels: [[0, 50, 0, 16 | (8 << 21)]] }))
  const old = {
    ...base,
    version: 1,
    edits: [
      [0, 52, 8, WATER],
      [0, 51, 8, 239],
      [0, 50, 8, FLOW],
      [0, 49, 8, STONE],
      [2, 51, 8, FLOW],
    ],
  }
  const copy = read(old)
  assert.equal(copy.version, 2)
  assert.equal(copy.edits.find(([x, y]) => x === 0 && y === 51)?.[3], FLOW)
  assert.ok(!copy.edits.some(([x, , , v]) => x === 2 && isFlow(v)))
  assert.equal(copy.channels!.find(([, y]) => y === 52)![3] & 31, 16)
  assert.deepEqual(read(copy).edits, copy.edits)
  assert.equal(old.edits[1][3], 239)
})

test('a 65-chunk recheck survives eviction and a late edit cancels stale support', () => {
  const r = new Rig()
  for (let cx = 1; cx < 65; cx++) r.load(cx, 0)
  const water: Cell[] = [],
    channels: Edit[] = []
  for (let x = 0; x < 1040; x++) {
    r.write([x, 49, 8, STONE])
    for (const z of [7, 9]) r.write([x, 50, z, STONE])
    if (!x || x === 1039) {
      r.write([x, 50, 8, STONE])
      continue
    }
    r.write([x, 51, 8, WATER])
    water.push([x, 51, 8])
    channels.push([x, 51, 8, 16])
  }
  r.water = new Water({ water, channels })
  for (let cx = 0; cx < 65; cx++) r.water.loaded(cx, 0)
  r.settle()
  assert.equal(r.get(1038, 50, 8), FILLED)
  for (let cx = 0; cx < 64; cx++) {
    const k = key(cx, 0),
      c = r.chunks.get(k)!
    r.water.unloaded(k, c.cells, c.original)
    r.chunks.delete(k)
  }
  r.set(1039, 50, 8, AIR)
  assert.equal(r.tick(9000), 0)
  assert.ok(r.water.busy)
  assert.equal(r.get(1038, 50, 8), FILLED)
  r.set(1039, 50, 8, STONE)
  r.settle()
  assert.equal(r.get(1038, 50, 8), FILLED)
  r.set(1039, 50, 8, AIR)
  r.settle()
  r.load(0, 0)
  assert.equal(r.get(1, 50, 8), FLOW)
  r.set(1039, 50, 8, STONE)
  r.settle()
  assert.equal(r.get(1, 50, 8), FILLED)
})

test('an unloaded wet tail gains support but waits to gain reach until after reload and resume', () => {
  const r = new Rig()
  for (let x = -2; x <= 1; x++)
    for (let z = 2; z <= 12; z++) {
      r.write([x, 49, z, STONE])
      r.write([x, 50, z, x === 0 && z >= 3 && z <= 11 ? AIR : STONE])
    }
  r.set(0, 50, 11, WATER)
  r.settle()
  assert.equal(r.get(0, 50, 4), 247)
  r.water.unloaded('0,0')
  r.chunks.delete('0,0')
  r.set(-1, 50, 3, WATER)
  r.settle()
  const copy = r.reload()
  assert.equal(copy.get(0, 50, 3), FILLED + 1)
  assert.equal(copy.get(0, 50, 4), 255)
  copy.tick()
  assert.equal(copy.get(0, 50, 4), 250)
})

test('coordinate limits discard illegal siblings before recording deliveries', () => {
  for (const sign of [1, -1])
    for (const axis of [0, 2]) {
      const edge = sign * 1e6
      const cell = (n: number): Cell => (axis === 0 ? [n, 55, 6] : [6, 55, n])
      const r = new Rig()
      const source = cell(edge),
        inward = cell(edge - sign)
      for (const [x, , z] of [source, inward]) {
        r.load(chunk(x), chunk(z))
      }
      for (const [x, , z] of [source, inward]) {
        r.write([x, 54, z, STONE])
        for (const d of [-1, 1])
          r.write([x + (axis === 2 ? d : 0), 55, z + (axis === 0 ? d : 0), STONE])
      }
      r.set(...source, WATER)
      r.tick()
      assert.equal(r.get(...inward), 241)
      assert.doesNotThrow(() => r.reload())
    }
})

test('only a direct opening activates a dormant outlet, including across cold owners', () => {
  const r = trench()
  r.write([-1, 50, 15, WATER])
  r.write([1, 50, 15, STONE])
  r.set(1, 50, 15, 7)
  r.set(-1, 50, 15, WATER)
  const copy = r.reload()
  copy.settle()
  assert.equal(copy.get(0, 50, 15), AIR)
  copy.water.unloaded('-1,0')
  copy.chunks.delete('-1,0')
  copy.set(0, 50, 15, STONE)
  copy.set(0, 50, 15, AIR)
  copy.settle()
  assert.equal(copy.get(0, 50, 15), AIR)
  const resumed = copy.reload()
  resumed.settle()
  assert.equal(resumed.get(0, 50, 15), FILLED + 1)
  assert.equal(resumed.get(-2, 50, 15), AIR)
})
