import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Water, type Cell } from '../src/water.ts'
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
import { mesh, MeshQueue, underwater } from '../src/mesh.ts'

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
        if (c) {
          c.original ??= c.cells.slice()
          c.cells[index(x - i * SIZE, y, z - j * SIZE)] = id
        }
      }
  }
  set(x: number, y: number, z: number, id: number) {
    this.write([x, y, z, id])
    this.water.changed(x, y, z, this.chunks.get(key(chunk(x), chunk(z)))!.cells)
  }
  tick() {
    const writes = this.water.step(this.chunks, (cx, cz) =>
      this.terrain.generate(cx, cz, this.edits.forChunk(cx, cz)),
    )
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
      water.changed(x, 21, z)
    }
  let ticks = 0,
    count = 0
  while (water.active) {
    assert.ok(++ticks < 100)
    const writes = water.step(chunks, () => assert.fail('Unexpected remote read'))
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
  const bank = r.chunks.get('0,0')!
  assert.equal(underwater(bank.cells, 6.5, 21.6, 11.5, bank.original), false)
  assert.equal(underwater(bank.cells, 6.5, 21.2, 11.5, bank.original), true)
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

test('a one-tick mountain source cannot flood after removal or wash away plants', () => {
  const r = new Rig()
  for (let x = -8; x <= 4; x++) for (let z = -11; z <= 1; z++) r.load(x, z)
  r.set(-28, 59, -74, WATER)
  assert.equal(r.tick(), 4)
  r.set(-28, 59, -74, AIR)
  assert.equal(r.tick(), 4)
  assert.deepEqual(r.edits.snapshot(), [])
  assert.equal(r.settle(), 1)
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

test('a closed gate protects the poppy across reload, delayed chunks and the tick cutoff', () => {
  const live = closeGate()
  const restored = live.reload()
  const delayed = live.reload()
  delayed.water.unloaded('0,0')
  delayed.chunks.delete('0,0')
  delayed.tick()
  delayed.load(0, 0)
  // Deliberately separate the draining donor and plant by more than one
  // budget, then reverse their order. Neither may depend on update order.
  const pending = live.water.snapshot()
  const filler: Cell[] = Array.from({ length: 260 }, (_, i) => [
    3 + (i % 10),
    60 + Math.floor(i / 140),
    Math.floor(i / 10) % 14,
  ])
  const first = pending.filter(([x]) => x < 0)
  const last = pending.filter(([x]) => x >= 0)
  const ordered = [...first, ...filler, ...last]
  const saved = live.edits.snapshot()
  const donorFirst = new Rig(saved, ordered)
  const plantFirst = new Rig(saved, ordered.slice().reverse())
  // Reload activates whole chunks. Move the donor's chunk behind the
  // plant's chunk to force the opposite order across the tick boundary.
  plantFirst.water.unloaded('-1,0')
  plantFirst.water.loaded(-1, 0)
  donorFirst.tick()
  plantFirst.tick()
  assert.equal(donorFirst.get(-1, 50, 15), AIR)
  assert.ok(donorFirst.water.snapshot().some(([x, y, z]) => x === 0 && y === 50 && z === 15))
  assert.equal(plantFirst.get(-1, 50, 15), FLOW + 2)
  assert.equal(plantFirst.get(0, 50, 15), POPPY)
  assert.ok(!plantFirst.water.snapshot().some(([x, y, z]) => x === 0 && y === 50 && z === 15))
  live.settle()
  assert.equal(live.get(0, 50, 15), POPPY)
  for (const r of [restored, delayed, donorFirst, plantFirst]) {
    r.settle()
    assert.deepEqual(r.edits.snapshot().sort(), live.edits.snapshot().sort())
    assert.deepEqual(r.water.snapshot(), [])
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

test('an offscreen stream must be traced past the padded border to its actual source', () => {
  for (const open of [false, true]) {
    const r = closeGate()
    if (open) r.set(-2, 50, 15, FLOW + 1)
    r.water.unloaded('-1,0')
    r.chunks.delete('-1,0')
    const frozen = r.water.snapshot().filter(([x, , z]) => x < 0 && z < 16)
    assert.ok(frozen.length > 0)
    r.settle()
    assert.equal(r.get(0, 50, 15), open ? FLOW + 3 : POPPY)
    assert.deepEqual(
      r.water.snapshot().filter(([x, , z]) => x < 0 && z < 16),
      frozen,
    )
    r.load(-1, 0)
    r.settle()
    assert.equal(r.get(0, 50, 15), open ? FLOW + 3 : POPPY)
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
  assert.equal(copy.get(-5, 21, 10), FLOW + 1)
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
    const { cells, original } = world.chunks.get('-1,1')!
    assert.equal(underwater(cells, -10, 21.8, 18, original), true)
    assert.equal(underwater(cells, -10, 21.89, 18, original), false)
    assert.deepEqual(mesh(cells, original).pos, before)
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
  const { cells, original } = copy.chunks.get('-1,0')!
  assert.deepEqual(mesh(cells, original).pos, surface)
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
  assert.equal(r.get(0, 50, 12), FLOW + 4)
  r.water.unloaded('-1,0')
  r.chunks.delete('-1,0')
  let reads = 0
  const generate = r.terrain.generate.bind(r.terrain)
  r.terrain.generate = (...args) => {
    reads++
    return generate(...args)
  }
  for (let i = 0; i < 20; i++) {
    r.water.changed(1, 50, 12)
    r.settle()
    assert.equal(r.get(0, 50, 12), FLOW + 4)
  }
  assert.equal(reads, 1)
  r.set(0, 50, 10, AIR)
  r.water.changed(1, 50, 12)
  r.tick()
  assert.equal(r.get(0, 50, 12), AIR)
  assert.equal(reads, 2)
  // Drainage at the second end changes the same chunk's padding again.
  r.settle()
  assert.equal(reads, 3)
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
  r.terrain.generate = () => assert.fail('An unchanged upstream chunk was regenerated')
  r.settle()
  assert.equal(r.get(199, 40, 8), FLOW + 4)
  assert.deepEqual(r.water.snapshot(), [])
})
