import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Water, type Cell } from '../src/water.ts'
import {
  AIR,
  FILLED,
  FLOW,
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
import { mesh, MeshQueue } from '../src/mesh.ts'

// Exercise padded chunks with real generation, loading and edit snapshots.
class Rig {
  chunks = new Map<string, { cells: Uint8Array; original?: Uint8Array }>()
  terrain = new Terrain('Lake150')
  edits = new Changes()
  water: Water
  constructor(edits: Edit[] = [], pending?: Cell[]) {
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
  write([x, y, z, id]: Edit) {
    const owner = this.chunks.get(key(chunk(x), chunk(z)))!
    owner.original ??= owner.cells.slice()
    this.edits.write([x, y, z, id], owner.original[index(x & 15, y, z & 15)])
    for (let i = chunk(x - 1); i <= chunk(x + 1); i++)
      for (let j = chunk(z - 1); j <= chunk(z + 1); j++) {
        const c = this.chunks.get(key(i, j))
        if (c) c.cells[index(x - i * SIZE, y, z - j * SIZE)] = id
      }
  }
  set(x: number, y: number, z: number, id: number) {
    this.write([x, y, z, id])
    this.water.changed(x, y, z, isWater(this.get(x, y + 1, z)))
  }
  tick() {
    const writes = this.water.step(this.chunks)
    for (const edit of writes) this.write(edit)
    return writes.length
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
        water: this.water.snapshot(),
      }),
    )
    return new Rig(save.edits, save.water)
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
  assert.equal(r.settle(), 1)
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
  assert.equal(loaded.get(-5, 21, 8), FLOW + 1)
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
  assert.equal(r.get(-1, 50, 15), FLOW + 2)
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
  const r = new Rig(s.edits, s.water)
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
      water.changed(x, 21, z, false)
    }
  let ticks = 0,
    count = 0
  while (water.active) {
    assert.ok(++ticks < 100)
    const writes = water.step(chunks)
    assert.ok(writes.length <= 192)
    for (const [x, y, z, id] of writes) {
      chunks.get(key(chunk(x), chunk(z)))!.cells[index(x & 15, y, z & 15)] = id
      count++
    }
  }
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
  const r = new Rig([], remote)
  assert.equal(r.water.active, false)
  assert.equal(r.water.pending().chunks.size, 0)
  r.set(-5, 21, 8, AIR)
  const saving = r.water.pending()
  assert.deepEqual([...saving.chunks.keys()], ['-1,0'])
  assert.equal(r.settle(), 2)
  assert.equal(r.get(-5, 21, 8), FLOW + 1)
  saving.committed()
  const drained = r.water.pending()
  assert.deepEqual([...drained.chunks], [['-1,0', []]])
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
