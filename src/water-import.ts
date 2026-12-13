import { AIR, FLOW, WATER, isFlow, isWater } from './blocks.ts'
import { Batch, coords, inside, pos, type Cell } from './water-solve.ts'
import { Terrain, chunk, index, key, type Edit } from './world.ts'
import type { Save } from './save.ts'

// Portable files are untrusted. Reconstruct the committed state *before*
// any queued player operations, including the case of an empty frontier.
export function verifyWater(save: Save, maxTerrainReads = 4096) {
  const legacy = save.version === 1
  const flow = new Set<number>()
  const ledger = new Map<number, number>()
  if (!save.channels?.length && !save.operations?.length && !save.edits.some((e) => e[3] >= 239))
    return
  const edits = new Map<number, number>()
  for (const [x, y, z, id] of save.edits) {
    const value = legacy && id === 239 ? FLOW : id
    if (isFlow(value)) flow.add(pos(x, y, z))
    edits.set(pos(x, y, z), value)
  }
  const ops = save.operations ?? []
  for (const [x, y, z, before] of ops) if (isFlow(before)) flow.add(pos(x, y, z))
  for (const [x, y, z, value] of save.channels ?? []) {
    const p = pos(x, y, z)
    if (ledger.has(p)) throw Error('Duplicate channel')
    ledger.set(p, value)
  }
  const terrain = new Terrain(save.seed)
  const cache = new Map<string, Uint8Array>()
  // Keep the immutable base for each portable-file owner until verification
  // finishes. Omit empty sky and store edits separately so a high waterfall
  // doesn't force us to cache all 80 layers. Uncapped local preview upgrades
  // still evict chunks to bound memory.
  const local = maxTerrainReads === Infinity
  const read = (p: number) => {
    const edited = edits.get(p)
    if (edited !== undefined) return edited
    const [x, y, z] = coords(p)
    if (!inside(x, y, z)) return -1
    const cx = chunk(x),
      cz = chunk(z),
      k = key(cx, cz)
    let cells = cache.get(k)
    if (!cells) {
      if (cache.size >= maxTerrainReads) throw Error('Too many water terrain reads')
      const base = terrain.generate(cx, cz)
      let end = base.length
      while (end && base[end - 1] === AIR) end--
      cells = base.slice(0, end)
      if (local && cache.size >= 64) cache.delete(cache.keys().next().value!)
      cache.set(k, cells)
    }
    return cells[index(x & 15, y, z & 15)] ?? AIR
  }
  const batch = new Batch(read, (p) => ledger.get(p) ?? 0)
  for (const _ of batch.rewind(ops)) {
    /* recover committed inputs */
  }
  const saved = new Map(batch.cells)
  const material = (p: number) => saved.get(p) ?? read(p)
  for (const [p, word] of ledger) {
    const id = material(p)
    if (!isWater(id) || (id === WATER) !== !!(word & 31)) throw Error('Invalid water permissions')
    for (let d = 0; d < 5; d++) {
      const n = (word >> (5 + 4 * d)) & 15
      if (d === 4 ? n !== 0 && n !== 8 : n > 7) throw Error('Invalid transfer')
    }
  }
  const seeds = new Set([...flow, ...ledger.keys()])
  for (const _ of batch.prove(seeds, legacy)) {
    /* complete before accepting the file */
  }
  for (const _ of batch.frontier()) {
    /* verify departures even on idle imports */
  }
  if (legacy) {
    // Retain only supplied preview flow. Never infer an outlet from a
    // pending coordinate. Original preview files remain independently usable.
    for (const p of flow) edits.set(p, batch.get(p))
    const channels: Edit[] = []
    for (const [p, word] of batch.channels) if (word) channels.push([...coords(p), word])
    save.edits = Array.from(edits, ([p, id]): Edit => [...coords(p), id])
    save.water = Array.from(batch.waiting, coords)
    save.channels = channels
    save.operations = []
    save.version = 2
    return
  }
  const waiting = new Set(save.water?.map((c: Cell) => pos(...c)))
  for (const p of seeds) {
    if (
      batch.get(p) !== material(p) ||
      batch.word(p) !== (ledger.get(p) ?? 0) ||
      batch.waiting.has(p) !== waiting.has(p)
    )
      throw Error('Inconsistent water state')
  }
}
