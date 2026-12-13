import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Water, type Cell } from '../src/water.ts'
import { chunk, index, key, HEIGHT, LAYER, type Edit } from '../src/world.ts'
import { WATER, STONE, AIR, POPPY } from '../src/blocks.ts'
import { world, put, SOURCE, ROCK, FLOWER, type World } from './reference/model.ts'
import { Simulation } from './reference/waves.ts'

const material = [AIR, STONE, POPPY, WATER]
// Same inputs, different storage and algorithms. Missing owners are cold
// reads from the fixture, and updates are written back to their real owner.
function compare(w: World, seed: number) {
  const sim = new Simulation(w)
  const cells = new Map<string, { cells: Uint8Array }>()
  const get = (cx: number, cz: number) => {
    const k = key(cx, cz)
    if (!cells.has(k)) cells.set(k, { cells: new Uint8Array(HEIGHT * LAYER).fill(STONE) })
    return cells.get(k)!
  }
  const points: Cell[] = []
  const channels: Edit[] = [],
    water: Cell[] = []
  const at = ([x, y, z]: Cell) => index(x & 15, y, z & 15)
  function write([x, y, z, id]: Edit) {
    get(chunk(x), chunk(z)).cells[at([x, y, z])] = id
  }
  const { min, max } = w.box
  for (let y = min[1]; y <= max[1]; y++)
    for (let z = min[2]; z <= max[2]; z++)
      for (let x = min[0]; x <= max[0]; x++) {
        const c: Cell = [x, y, z],
          p = w.box.at(...c)
        points[p] = c
        write([...c, material[w.kind[p]]])
        if (w.permits[p]) {
          channels.push([...c, w.permits[p]])
          water.push(c)
        }
      }
  let game = new Water({ water, channels })
  const read = (p: number) => cells.get(w.box.owner[p])!.cells[at(points[p])]
  const paused = new Set<string>()
  let n = 0
  function wave() {
    const visible = new Map(cells)
    for (const k of cells.keys()) {
      if (paused.has(k)) {
        visible.delete(k)
        game.unloaded(k)
      } else {
        const [x, z] = k.split(',').map(Number)
        game.loaded(x, z)
      }
    }
    sim.wave({ paused })
    const budget = [1, 2, 191, 192, 193][seed % 5]
    do game.step(visible, get, write, budget)
    while (game.busy)
    const bytes = sim.bytes
    for (const p of w.box.order) {
      const actual = read(p),
        expected = bytes[p] || material[sim.world.kind[p]]
      if (expected !== actual)
        assert.fail(
          'seed ' +
            seed +
            ' wave ' +
            n +
            ' cell ' +
            points[p] +
            ' expected ' +
            expected +
            ' got ' +
            actual,
        )
    }
    const saved = game.checkpoint()
    const byCell = new Map(saved.channels.map(([x, y, z, word]) => [w.box.at(x, y, z), word]))
    const reference = JSON.parse(sim.checkpoint())
    for (const p of w.box.order) {
      const word = byCell.get(p) ?? 0
      assert.equal(word & 31, sim.world.permits[p])
      if (reference.delivered)
        for (let d = 0; d < 5; d++) {
          const amount = ((word >> (5 + 4 * d)) & 15) - 1
          if (amount !== reference.delivered[p * 5 + d])
            assert.fail('seed ' + seed + ' wave ' + n + ' transfer ' + points[p] + ' face ' + d)
        }
    }
    assert.deepEqual(
      saved.water.map((c) => w.box.at(...c)).sort(),
      [...new Set(sim.waiting.map((e) => Math.floor(e / 5)))].sort(),
    )
    if (++n % 3 === 0) game = new Water(saved)
    assert.ok(n < 100)
  }
  function edit(p: number, kind: number) {
    const c = points[p]
    const before = read(p)
    if (before === material[kind]) return
    sim.edit(p, kind)
    write([...c, material[kind]])
    game.changed(...c, before, material[kind])
  }
  return {
    wave,
    edit,
    paused,
    read,
    settle() {
      paused.clear()
      do wave()
      while (game.active || sim.waiting.length)
    },
  }
}

test('production matches the reference after each wave, including paused chunks, reload and edits', () => {
  for (let seed = 1; seed <= 1024; seed++) {
    let rng = seed
    const pick = (n: number) => {
      rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0
      return Math.floor((rng * n) / 2 ** 32)
    }
    const w = world([-3, 0, -3], [3, 3, 3])
    const inside: number[] = []
    for (let x = -3; x <= 3; x++)
      for (let z = -3; z <= 3; z++)
        for (let y = 0; y <= 3; y++) {
          const p = w.box.at(x, y, z)
          if (Math.abs(x) === 3 || Math.abs(z) === 3) {
            put(w, p, ROCK)
            continue
          }
          inside.push(p)
          const kind = pick(10) < 2 ? ROCK : pick(10) < 2 ? SOURCE : pick(10) === 0 ? FLOWER : 0
          put(w, p, kind, kind === SOURCE ? (pick(3) ? 31 : pick(32)) : 0)
        }
    const r = compare(w, seed)
    r.wave()
    r.paused.add(w.box.owner[inside[pick(inside.length)]])
    for (let i = 0; i < 6; i++) {
      if (i === 3) r.paused.clear()
      for (let j = 0; j < 2; j++) r.edit(inside[pick(inside.length)], [0, ROCK, SOURCE][pick(3)])
      r.wave()
    }
    r.settle()
  }
})
