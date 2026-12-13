import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  AIR,
  FLOWER,
  ROCK,
  SOURCE,
  world,
  put,
  solve,
  flowBytes,
  type World,
} from './reference/model.ts'
import { Simulation } from './reference/waves.ts'
import { crosscheck } from './reference/crosscheck.ts'

// Each trial has its own seed. Reproduce a failure with WATER_SEED=<number>.
function trial(seed: number) {
  let state = seed
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 2 ** 32
  }
  const pick = (n: number) => Math.floor(random() * n)
  const w = world([-2, 0, -2], [2, 3, 2])
  const { box } = w
  const wall = random() < 0.5
  for (let x = -2; x <= 2; x++)
    for (let z = -2; z <= 2; z++) {
      const floor = pick(3)
      for (let y = 0; y <= 3; y++) {
        const edge = Math.abs(x) === 2 || Math.abs(z) === 2
        const solid = y < floor || (edge && wall && random() < 0.9) || random() < 0.09
        put(w, box.at(x, y, z), solid ? ROCK : random() < 0.12 ? FLOWER : AIR)
      }
    }
  const open = box.order.filter((p) => w.kind[p] !== ROCK)
  for (let i = Math.min(1 + pick(6), open.length - 1); i > 0; i--) {
    const p = open.splice(pick(open.length), 1)[0]
    put(w, p, SOURCE, random() < 0.8 ? 31 : pick(32))
  }
  const order = box.order.slice()
  for (let i = order.length - 1; i > 0; i--) {
    const j = pick(i + 1)
    const t = order[i]
    order[i] = order[j]
    order[j] = t
  }
  const expected = solve(w)
  assert.deepEqual(crosscheck(w), expected, 'independent exposure and incoming-path calculation')
  assert.deepEqual(solve(w, undefined, order), expected, 'sweep order')

  const more: World = { box, kind: w.kind.slice(), permits: w.permits.slice() }
  put(more, open[pick(open.length)], SOURCE)
  const increased = solve(more)
  for (const p of box.order) {
    assert.ok(increased.reach[p] >= expected.reach[p], 'source reduced reach at ' + p)
    assert.ok(increased.holds[p] >= expected.holds[p], 'source revoked support at ' + p)
  }

  const budget = [1, 2, 191, 192, 193][seed % 5]
  const paused = new Set([box.owner[pick(box.size)]])
  let s = new Simulation(w)
  const pauseAfter = pick(4)
  for (let i = 0; i < pauseAfter; i++) s.wave({ order, budget, paused })
  const resumed = Simulation.restore(s.checkpoint())
  resumed.settle({ paused, order, budget })
  const copy = Simulation.restore(resumed.checkpoint())
  copy.settle({ order, budget })
  const live = new Simulation(w)
  live.settle()
  assert.deepEqual(copy.bytes, flowBytes(w, expected), 'wave versus unrestricted solve')
  assert.deepEqual(copy.world.kind, live.world.kind, 'plant loss')
  assert.equal(copy.checkpoint(), live.checkpoint(), 'settled checkpoint')
  assert.equal(copy.wave(), false)

  // Interrupt growth with a source removal, floor cut or dam, then verify
  // that the retracted state can still reach exactly the new least solution.
  const sources = box.order.filter((p) => w.kind[p] === SOURCE)
  const target = seed % 3 === 0 ? sources[pick(sources.length)] : box.order[pick(box.size)]
  s.edit(target, seed % 3 === 1 ? ROCK : AIR)
  s = Simulation.restore(s.checkpoint())
  s.settle({ order, budget })
  assert.deepEqual(s.bytes, flowBytes(s.world, crosscheck(s.world)), 'post-edit result')
  assert.deepEqual(s.waiting, [])
}

test('all 6,561 walled 2×2×2 layouts, including every possible extra source', () => {
  const w = world([-1, 0, -1], [2, 1, 2])
  w.kind.fill(ROCK)
  const cells: number[] = []
  for (let x = 0; x <= 1; x++)
    for (let y = 0; y <= 1; y++) for (let z = 0; z <= 1; z++) cells.push(w.box.at(x, y, z))
  for (let code = 0; code < 3 ** cells.length; code++) {
    let n = code
    for (const p of cells) {
      put(w, p, [AIR, ROCK, SOURCE][n % 3])
      n = Math.floor(n / 3)
    }
    const baseline = solve(w)
    assert.deepEqual(baseline, crosscheck(w), 'layout ' + code)
    for (const p of cells)
      if (w.kind[p] === AIR) {
        put(w, p, SOURCE)
        const extra = solve(w)
        for (const q of cells) {
          if (extra.reach[q] < baseline.reach[q] || extra.holds[q] < baseline.holds[q])
            assert.fail('layout ' + code + ' lost water at ' + q + ' after adding source at ' + p)
        }
        put(w, p, AIR)
      }
  }
})

const single = process.env.WATER_SEED
const seeds =
  single === undefined ? Array.from({ length: 4096 }, (_, i) => 0x5eed0000 + i) : [Number(single)]
test('reference properties across ' + seeds.length + ' seeded worlds', () => {
  for (const seed of seeds) {
    try {
      trial(seed)
    } catch (cause) {
      throw new Error(
        'Reproduce with WATER_SEED=' + seed + ' node --test tests/reference-properties.test.ts',
        { cause },
      )
    }
  }
})
