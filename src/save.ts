import { blocks, solid } from './blocks.ts'
import { chunk, HEIGHT, index, Terrain, type Edit } from './world.ts'
export type Player = {
  x: number
  y: number
  z: number
  yaw: number
  pitch: number
  flying: boolean
}
export type Save = {
  version: 1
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
export function parseSave(json: string): Save {
  function check(ok: boolean) {
    if (!ok) throw Error('Invalid or unsupported world file.')
  }
  check(json.length <= limit)
  const s: Save = JSON.parse(json)
  check(s && s.version === 1 && label(s.seed, 64) && label(s.name, 40) && between(s.time, 0, 1))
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
  check(Array.isArray(s.edits))
  for (const e of s.edits) {
    check(
      Array.isArray(e) &&
        e.length === 4 &&
        e.every(Number.isInteger) &&
        coordinate(e[0]) &&
        coordinate(e[2]) &&
        between(e[1], 0, HEIGHT - 1) &&
        (e[3] === 0 || block(e[3])),
    )
  }
  const { x, y, z, yaw, pitch, flying } = p
  return {
    version: 1,
    id: crypto.randomUUID(),
    updated: Date.now(),
    name: s.name.slice(0, 33) + ' (copy)',
    seed: s.seed,
    bar: s.bar,
    slot: s.slot,
    time: s.time,
    player: { x, y, z, yaw, pitch, flying },
    edits: s.edits,
  }
}
let db: Promise<IDBDatabase>
function database() {
  return (db ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('mycraft-v1', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('worlds', { keyPath: 'id' })
    req.onerror = () => reject(req.error)
    req.onsuccess = () => resolve(req.result)
  }))
}
async function request<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
) {
  const tx = (await database()).transaction('worlds', mode)
  return new Promise<T>((resolve, reject) => {
    const req = action(tx.objectStore('worlds'))
    tx.oncomplete = () => resolve(req.result)
    tx.onabort = () => reject(tx.error)
  })
}
export const list = () => request<Save[]>('readonly', (s) => s.getAll())
export function save(world: Save) {
  world.updated = Date.now()
  return request('readwrite', (s) => s.put(world))
}
