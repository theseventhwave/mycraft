import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Terrain, index, HEIGHT } from '../src/world.ts'
import { solid } from '../src/blocks.ts'
import { create, parseSave } from '../src/save.ts'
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
