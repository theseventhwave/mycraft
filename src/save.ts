import { blocks, solid, isFlow } from './blocks.ts'
import type { WaterState } from './water.ts'
import { verifyWater } from './water-import.ts'
import { blocked } from './player.ts'
import { chunk, SIZE, HEIGHT, index, Terrain, type Edit } from './world.ts'
export type Player = {
  x: number
  y: number
  z: number
  yaw: number
  pitch: number
  flying: boolean
}
export type Save = WaterState & {
  version: 1 | 2
  id: string
  name: string
  seed: string
  updated: number
  time: number
  player: Player
  bar: number[]
  slot: number
  edits: Edit[]
}
export function create(name: string, seed: string): Save {
  const t = new Terrain(seed)
  const [x, start, z] = t.spawn()
  const a = t.generate(chunk(x), chunk(z))
  let y = start
  while (
    solid(a[index(Math.floor(x) & 15, y, Math.floor(z) & 15)]) ||
    solid(a[index(Math.floor(x) & 15, y + 1, Math.floor(z) & 15)])
  )
    y++
  return {
    version: 1,
    id: crypto.randomUUID(),
    name,
    seed,
    updated: Date.now(),
    time: 0.25,
    player: { x, y, z, yaw: 0, pitch: -0.21, flying: false },
    bar: [1, 3, 7, 11, 10, 13, 17, 14, 16],
    slot: 0,
    edits: [],
  }
}
export const limit = 16 * 1024 * 1024
const between = (n: number, a: number, b: number) => Number.isFinite(n) && n >= a && n <= b
const coordinate = (n: number) => between(n, -1000000, 1000000)
const block = (n: number) => Number.isInteger(n) && n > 0 && n < blocks.length
const label = (s: string, max: number) =>
  typeof s === 'string' && s.length <= max && s.trim().length > 0
export class InvalidImport extends Error {}

// Text inputs remove newlines and URLs replace lone surrogate code units.
// Apply this restriction only to the form and links. JSON files preserve
// the exact legacy seed, which is needed to regenerate the original terrain.
export function shareable(seed: string) {
  return !/[\r\n]/.test(seed) && new URLSearchParams({ seed }).get('seed') === seed
}

// Browser saves can exceed the portable file size limit. Only migration of
// preview flow needs a new world. Leave the original and its revision intact.
export function previewCopy(world: Save): Save | undefined {
  if (world.version !== 1 || !world.edits.some((e) => e[3] >= 239)) return
  const copy = {
    ...world,
    id: crypto.randomUUID(),
    updated: Date.now(),
    name: world.name.slice(0, 33) + ' (copy)',
  }
  verifyWater(copy, Infinity)
  return copy
}

export function parseSave(json: string): Save {
  function check(ok: boolean) {
    if (!ok) throw Error('Invalid or unsupported world file.')
  }
  check(json.length <= limit)
  const s: Save = JSON.parse(json)
  check(
    s &&
      (s.version === 1 || s.version === 2) &&
      label(s.seed, 64) &&
      label(s.name, 40) &&
      between(s.time, 0, 1),
  )
  check(
    Array.isArray(s.bar) &&
      s.bar.length === 9 &&
      s.bar.every(block) &&
      Number.isInteger(s.slot) &&
      between(s.slot, 0, 8),
  )
  const p = s.player
  check(
    p &&
      coordinate(p.x) &&
      coordinate(p.z) &&
      between(p.y, 0, HEIGHT + 30) &&
      between(p.pitch, -Math.PI / 2, Math.PI / 2) &&
      between(p.yaw, -1e6, 1e6) &&
      typeof p.flying === 'boolean',
  )
  const validCell = (e: number[]) =>
    Array.isArray(e) &&
    e.every(Number.isInteger) &&
    coordinate(e[0]) &&
    coordinate(e[2]) &&
    between(e[1], 0, HEIGHT - 1)
  if (s.water !== undefined)
    check(Array.isArray(s.water) && s.water.every((c) => validCell(c) && c.length === 3))
  check(Array.isArray(s.edits))
  const material = (id: number) => id === 0 || block(id)
  for (const e of s.edits) {
    check(
      validCell(e) &&
        e.length === 4 &&
        (material(e[3]) || (s.version === 1 ? e[3] >= 239 && e[3] <= 247 : isFlow(e[3]))),
    )
  }
  if (s.version === 2) {
    check(
      Array.isArray(s.channels) &&
        s.channels.every((e) => validCell(e) && e.length === 4 && between(e[3], 1, 2 ** 25 - 1)),
    )
    check(
      Array.isArray(s.operations) &&
        s.operations.every(
          (e) =>
            validCell(e) &&
            e.length === 5 &&
            (material(e[3]) || isFlow(e[3])) &&
            material(e[4]) &&
            e[3] !== e[4],
        ),
    )
  } else {
    delete s.channels
    delete s.operations
  }
  verifyWater(s)
  // The padded chunk covers the entire body even at a corner. Apply edits
  // first so a player can also be standing inside an excavated tunnel.
  const cx = chunk(p.x),
    cz = chunk(p.z)
  const cells = new Terrain(s.seed).generate(cx, cz, s.edits)
  const nearby = {
    get: (x: number, y: number, z: number) => cells[index(x - cx * SIZE, y, z - cz * SIZE)] ?? 0,
  }
  if (blocked(nearby, p))
    throw new InvalidImport('Player is inside a block or outside the playable world.')
  const { x, y, z, yaw, pitch, flying } = p
  return {
    version: s.version,
    channels: s.channels,
    operations: s.operations,
    id: crypto.randomUUID(),
    updated: Date.now(),
    name: s.name.slice(0, 33) + ' (copy)',
    seed: s.seed,
    bar: s.bar,
    slot: s.slot,
    time: s.time,
    player: { x, y, z, yaw, pitch, flying },
    edits: s.edits,
    water: s.water,
  }
}
