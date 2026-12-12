import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Changes, Terrain, index, HEIGHT } from '../src/world.ts'
import { solid } from '../src/blocks.ts'
import { create, parseSave, shareable } from '../src/save.ts'
import { mesh } from '../src/mesh.ts'
test('terrain repeats across generations and differs by seed', () => {
  const a = new Terrain('test')
  assert.deepEqual(a.generate(2, -3), new Terrain('test').generate(2, -3))
  assert.notDeepEqual(a.generate(2, -3), new Terrain('other').generate(2, -3))
})
test('chunk edges and their halos agree, including a reloaded edit across zero', () => {
  const t = new Terrain('test'),
    left = t.generate(-1, 0),
    right = t.generate(0, 0)
  for (let y = 0; y < HEIGHT; y++)
    for (let z = 0; z < 16; z++)
      for (let x = -1; x <= 0; x++) assert.equal(left[index(16 + x, y, z)], right[index(x, y, z)])
  const s = create('A', 'test')
  s.edits = [
    [-1, 60, 0, 7],
    [0, 60, 0, 7],
  ]
  const { edits } = parseSave(JSON.stringify(s))
  for (const cx of [-1, 0]) {
    const a = t.generate(cx, 0, edits)
    assert.equal(a[index(-cx * 16, 60, 0)], 7)
    assert.equal(a[index(-cx * 16 - 1, 60, 0)], 7)
    assert.equal(mesh(a).count - mesh(t.generate(cx, 0)).count, 5 * 6)
  }
})
test('spawns have headroom', () => {
  for (let i = 0; i < 50; i++) {
    const { player: p, seed } = create('world', String(i))
    const a = new Terrain(seed).generate(Math.floor(p.x / 16), Math.floor(p.z / 16))
    for (const y of [p.y, p.y + 1])
      assert.ok(!solid(a[index(Math.floor(p.x) & 15, y, Math.floor(p.z) & 15)]))
  }
})
test('save roundtrip creates a fresh copy and rejects malformed data', () => {
  const s = create('House', 'My seed')
  s.edits = [[0, 30, -1, 3]]
  const copy = parseSave(JSON.stringify(s))
  assert.notEqual(copy.id, s.id)
  assert.deepEqual(copy.player, s.player)
  assert.deepEqual(copy.edits, s.edits)
  for (const bad of [
    { version: 2 },
    { edits: [[0, 80, 0, 3]] },
    { edits: [[1, 1, 1, 55]] },
    { player: null },
    { seed: {} },
    { slot: -1 },
    { bar: [] },
  ])
    assert.throws(() => parseSave(JSON.stringify({ ...s, ...bad })))
  assert.throws(() => parseSave('{'))
})
import { Movement, pick, intersects } from '../src/player.ts'
test('picking, player bounds and collisions', () => {
  const world = { get: (x: number, y: number, z: number) => (y === 0 || z === -2 ? 3 : 0) }
  const p = { x: 0.5, y: 1, z: 0.5, yaw: 0, pitch: 0, flying: false }
  assert.deepEqual(pick(world, [0.5, 2.6, 0.5], [0, 0, -1]), {
    point: [0, 2, -2],
    previous: [0, 2, -1],
    id: 3,
  })
  assert.ok(intersects(p, 0, 2, 0))
  assert.ok(!intersects(p, 0, 0, 0))
  const m = new Movement()
  m.keys.add('KeyW')
  m.update(world, p, 1)
  assert.equal(p.y, 1)
  assert.ok(p.z >= -0.700001 && p.z < -0.6)
  m.keys.add('Space')
  m.update(world, p, 0.25)
  assert.ok(p.y > 2)
  m.jump(p, 100)
  m.jump(p, 300)
  assert.ok(p.flying)
})
test('changes cover adjacent chunk halos and keep only the last edit', () => {
  const changes = new Changes()
  changes.record([0, 20, -1, 7])
  changes.record([0, 20, -1, 0])
  changes.record([5, 20, -5, 16])
  assert.equal(changes.snapshot().length, 2)
  assert.equal(changes.forChunk(0, -1).length, 2)
  for (const [cx, cz] of [
    [-1, 0],
    [-1, -1],
    [0, 0],
  ])
    assert.deepEqual(changes.forChunk(cx, cz), [[0, 20, -1, 0]])
  assert.deepEqual(changes.forChunk(1, 0), [])
})
test('only dirty owner chunks are persisted, keeping concurrent edits and prior blocks', () => {
  const changes = new Changes()
  changes.record([0, 20, 0, 3], true)
  assert.equal(changes.pending().chunks.size, 0)
  changes.record([1, 21, 1, 7])
  const write = changes.pending()
  assert.deepEqual(
    [...write.chunks],
    [
      [
        '0,0',
        [
          [0, 20, 0, 3],
          [1, 21, 1, 7],
        ],
      ],
    ],
  )
  changes.record([0, 20, 0, 0])
  changes.record([-1, 20, 0, 5])
  write.committed()
  const next = changes.pending()
  assert.deepEqual(next.chunks.get('0,0'), [
    [0, 20, 0, 0],
    [1, 21, 1, 7],
  ])
  assert.deepEqual(next.chunks.get('-1,0'), [[-1, 20, 0, 5]])
  next.committed()
  assert.equal(changes.pending().chunks.size, 0)
})
test('a quick jump between frames is consumed once, cleared by pause or a flight toggle', () => {
  const floor = { get: (_x: number, y: number) => (y === 0 ? 3 : 0) }
  const p = { x: 0.5, y: 1, z: 0.5, pitch: 0, yaw: 0, flying: false }
  const m = new Movement()
  m.jump(p, 0)
  m.clear()
  m.update(floor, p, 0.016)
  assert.equal(p.y, 1)
  m.jump(p, 400)
  m.jump(p, 500)
  assert.ok(p.flying)
  m.jump(p, 800)
  m.jump(p, 900)
  m.update(floor, p, 0.016)
  assert.equal(p.y, 1)
  m.jump(p, 1300)
  m.update(floor, p, 0.016)
  assert.ok(p.y > 1)
  m.update(floor, p, 1)
  assert.equal(p.y, 1)
})
test('swimmers can exit Lake150 onto sand without flying', () => {
  const { player: p, seed } = create('Lake', 'Lake150')
  const terrain = new Terrain(seed),
    cells = [terrain.generate(0, 0), terrain.generate(0, 1)]
  const world = {
    get: (x: number, y: number, z: number) => cells[Math.floor(z / 16)]?.[index(x, y, z & 15)] ?? 0,
  }
  const m = new Movement()
  m.keys.add('KeyW')
  for (let i = 0; i < 160; i++) m.update(world, p, 1 / 60)
  assert.ok(p.y < 22 && p.z < 16)
  m.keys.clear()
  m.keys.add('KeyS')
  m.keys.add('Space')
  for (let i = 0; i < 180 && p.z < 18; i++) m.update(world, p, 1 / 60)
  assert.ok(p.z >= 18 && p.y >= 22 && !p.flying)
})

test('import checks bounds, generated cells and edited headroom across chunk corners', () => {
  const save = create('Lake', 'Lake150')
  const read = (player: Partial<typeof save.player>, edits: number[][] = []) =>
    parseSave(JSON.stringify({ ...save, player: { ...save.player, ...player }, edits }))
  for (const p of [{ x: 999999 }, { z: -999999 }, { y: HEIGHT + 26 }, { y: 1 }])
    assert.throws(() => read(p), /Player/)
  assert.throws(() => read({}, [[0, 25, 24, 3]]), /Player/)
  const edge = { x: -0.1, z: -0.1, y: 70.5 }
  assert.throws(() => read(edge, [[0, 72, 0, 7]]), /Player/)
  assert.doesNotThrow(() =>
    read(edge, [
      [0, 72, 0, 7],
      [0, 72, 0, 0],
    ]),
  )
  assert.doesNotThrow(() =>
    read({ y: 1 }, [
      [0, 1, 24, 0],
      [0, 2, 24, 0],
    ]),
  )
})
test('file backups preserve exact seeds, including those that cannot be linked', () => {
  const seed = ' Lake150 + & 🌲 '
  const save = create('Lake', seed)
  const copy = parseSave(JSON.stringify(save))
  assert.equal(copy.seed, seed)
  assert.equal(shareable(seed), true)
  for (const legacy of ['ab\ncd', 'ab\rcd', 'x\ud800']) {
    const original = create('Legacy', legacy)
    assert.equal(shareable(legacy), false)
    const restored = parseSave(JSON.stringify(original))
    assert.equal(restored.seed, legacy)
    assert.deepEqual(new Terrain(restored.seed).generate(0, 0), new Terrain(legacy).generate(0, 0))
  }
})
