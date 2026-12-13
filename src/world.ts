import { createNoise2D, createNoise3D } from 'simplex-noise'
import * as B from './blocks.ts'
export const SIZE = 16,
  HEIGHT = 80,
  SEA = 21
// One extra column on every side lets meshing and AO sample adjacent chunks.
export const WIDTH = SIZE + 2,
  LAYER = WIDTH * WIDTH
export const index = (x: number, y: number, z: number) => x + 1 + (z + 1) * WIDTH + y * LAYER
export const chunk = (n: number) => Math.floor(n / SIZE)
export const key = (x: number, z: number) => x + ',' + z
export type Edit = [number, number, number, number]
export function random(seed: string) {
  let h = 2166136261
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  return () => {
    h = (Math.imul(h, 1664525) + 1013904223) >>> 0
    return h / 4294967296
  }
}
export function hash(x: number, z: number) {
  let h = Math.imul(x, 374761393) + Math.imul(z, 668265263)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}
export class Terrain {
  noise
  cave
  offset
  panorama
  constructor(seed: string, panorama = false) {
    this.panorama = panorama
    const rng = random(seed)
    this.noise = createNoise2D(rng)
    this.cave = createNoise3D(rng)
    this.offset = Math.floor(rng() * 1e6)
  }
  height(x: number, z: number) {
    const n = this.noise
    if (this.panorama) {
      const lake = 36 - Math.hypot((x + 4) * 0.91, (z + 23) * 0.91)
      const island = Math.hypot((x - 17) * 0.88, (z + 24) * 0.85)
      const far = Math.max(0, Math.min(1, (-z - 37) / 38))
      const shore = 30 - Math.max(0, lake) * 1.4 + n(x / 19, z / 21) * 2
      const ridge = far * (11 + 12 * n(x / 28, z / 34) + 6 * n(x / 12, z / 18))
      return Math.floor(
        Math.max(
          shore + ridge,
          Math.min(25, 30 - island * 0.57),
          31 - Math.max(0, 8 - z) * 1.5 + n(x / 7, z / 8) * 0.7,
        ),
      )
    }
    const hills =
      n(x / 90, z / 90) * 10 +
      n(x / 34, z / 34) * 4 +
      n(x / 16, z / 16) * 1.4 +
      n(x / 7, z / 7) * 0.52
    const peaks = Math.max(0, n(x / 145 + 35, z / 145 + 35) - 0.19)
    return Math.max(4, Math.floor(23 + hills + peaks * peaks * 46))
  }
  spawn() {
    // Look out over the coast, leaving clear space around the player.
    for (let r = 0; r < 256; r += 4)
      for (let x = -r; x <= r; x += 4) {
        const y = this.height(x, r)
        if (y >= 23 && y <= 28 && this.height(x, r - 10) <= SEA && this.height(x, r - 1) <= y)
          return [x + 0.5, y + 1, r + 0.5]
      }
    return [0.5, Math.max(SEA, this.height(0, 0)) + 1, 0.5]
  }
  generate(cx: number, cz: number, edits: Edit[] = []) {
    return this.generateChunk(cx, cz, edits).cells
  }
  generateChunk(cx: number, cz: number, edits: Edit[] = []) {
    const a = new Uint8Array(LAYER * HEIGHT)
    const ox = cx * SIZE,
      oz = cz * SIZE
    function put(x: number, y: number, z: number, b: number, empty = false) {
      x -= ox
      z -= oz
      if (x < -1 || x > SIZE || z < -1 || z > SIZE || y < 0 || y >= HEIGHT) return
      const i = index(x, y, z)
      if (!empty || !a[i]) a[i] = b
    }
    for (let z = oz - 1; z <= oz + SIZE; z++)
      for (let x = ox - 1; x <= ox + SIZE; x++) {
        const h = this.height(x, z),
          r = hash(x + this.offset, z)
        for (let y = 0; y <= Math.max(h, SEA); y++) {
          if (
            !this.panorama &&
            y > 1 &&
            y < h - 2 &&
            Math.abs(this.cave(x / 20, y / 14, z / 20)) < 0.105 &&
            this.noise(x / 34 + 21, z / 38) > 0.04
          )
            continue
          let id =
            y > h
              ? B.WATER
              : y < h - 3
                ? B.STONE
                : h <= SEA + 1
                  ? B.SAND
                  : y < h
                    ? B.DIRT
                    : h >= 42
                      ? B.SNOW
                      : h > 36
                        ? B.STONE
                        : B.GRASS
          if (this.panorama && y < h - 1) id = B.STONE
          put(x, y, z, id)
        }
        if (h > SEA + 1 && h < 36 && r < 0.16 && (!this.panorama || z < 7))
          put(x, h + 1, z, r < 0.034 ? B.POPPY : r < 0.067 ? B.DAISY : B.WEED)
      }
    for (let z = oz - 3; z <= oz + SIZE + 2; z++)
      for (let x = ox - 3; x <= ox + SIZE + 2; x++) {
        const r = hash(z + this.offset, x + 129)
        if (r > (this.panorama ? 0.013 : 0.017)) continue
        const y = this.height(x, z) + 1
        if (y < 25 || y > 38 || (this.panorama && (z > 0 || Math.hypot(x - 13, z + 20) < 10)))
          continue
        const pine = y > 30 || r < 0.009
        const top = y + (pine ? 7 : 4) + Math.floor(hash(x, z) * 3)
        for (let j = y; j <= top; j++) put(x, j, z, B.LOG)
        for (let j = pine ? y + 2 : top - 2; j <= top + 1; j++) {
          const radius = pine
            ? j === top + 1
              ? 0
              : j >= top - 1 || j % 2
                ? 1
                : 2
            : j === top + 1
              ? 1
              : 2
          for (let u = -radius; u <= radius; u++)
            for (let v = -radius; v <= radius; v++)
              if (u * u + v * v <= radius * radius + 1)
                put(x + u, j, z + v, pine ? B.PINE : B.LEAVES, true)
        }
      }
    if (this.panorama) {
      cabin(put)
      for (const [x, z, id] of [
        [3, 8, B.DAISY],
        [4, 8, B.POPPY],
        [2, 8, B.POPPY],
        [-4, 8, B.DAISY],
        [-2, 8, B.WEED],
        [1, 8, B.WEED],
        [-3, 9, B.POPPY],
      ])
        put(x, this.height(x, z) + 1, z, id)
    }
    // Untouched chunks only need one array. Edited chunks retain the
    // generated terrain so drainage can discard redundant overrides.
    const original = edits.length ? a.slice() : undefined
    for (const e of edits) put(...e)
    return { cells: a, original }
  }
}
// A little lakeside lodge just for the title scene.
function cabin(put: (x: number, y: number, z: number, b: number) => void) {
  for (let x = 9; x <= 17; x++)
    for (let z = -27; z <= -20; z++) {
      put(x, 25, z, 9)
      for (let y = 26; y < 31; y++) {
        const window = y > 26 && y < 29 && ([10, 11, 15, 16].includes(x) || z === -23 || z === -24)
        put(
          x,
          y,
          z,
          (x === 9 || x === 17) && (z === -27 || z === -20)
            ? B.LOG
            : window
              ? B.CRYSTAL
              : x === 13 && y < 29
                ? B.LOG
                : B.PLANK,
        )
      }
    }
  for (let x = 8; x <= 18; x++)
    for (let z = -28; z <= -19; z++) {
      const roof = 35 - Math.abs(x - 13)
      for (let y = 31; y < roof; y++) put(x, y, z, z === -19 ? 0 : B.PLANK)
      put(x, roof, z, B.BRICK)
      put(x, roof - 1, z, z === -19 ? B.LOG : B.BRICK)
    }
  for (let y = 33; y < 39; y++) put(15, y, -25, 9)
  for (let x = 9; x <= 17; x++) put(x, 30, -19, B.LOG)
  put(13, 32, -19, B.CRYSTAL)
  for (let z = -19; z <= -13; z++)
    for (let x = 13; x <= 14; x++) {
      put(x, 26, z, 0)
      put(x, 25, z, B.GRAVEL)
    }
}

// Index edits by the chunks whose geometry they affect, including border AO.
// Streaming a new chunk should not scan the player's entire edit history.
export class Changes {
  private all = new Map<string, Edit>()
  private regions = new Map<string, Map<string, Edit>>()

  private dirty = new Map<string, Edit>()

  record(edit: Edit, loaded = false) {
    this.update(edit, loaded, false)
  }

  write(edit: Edit, original: number) {
    // Air over a mined block or a washed-away plant is a real edit.
    this.update(edit, false, edit[3] === B.AIR && original === B.AIR)
  }

  private update(edit: Edit, loaded: boolean, remove: boolean) {
    const [x, y, z] = edit
    const id = [x, y, z].join(',')
    if (remove) this.all.delete(id)
    else this.all.set(id, edit)
    if (!loaded) this.dirty.set(key(chunk(x), chunk(z)), edit)
    for (let i = chunk(x - 1); i <= chunk(x + 1); i++) {
      for (let j = chunk(z - 1); j <= chunk(z + 1); j++) {
        const k = key(i, j)
        let region = this.regions.get(k)
        if (remove) {
          region?.delete(id)
          if (!region?.size) this.regions.delete(k)
          continue
        }
        if (!region) this.regions.set(k, (region = new Map()))
        region.set(id, edit)
      }
    }
  }

  forChunk(cx: number, cz: number) {
    return Array.from(this.regions.get(key(cx, cz))?.values() ?? [])
  }

  // Only the owning chunk persists an edit, even at a mesh boundary.
  // New edits during an in-flight transaction must survive its acknowledgement.
  pending() {
    const changes = new Map(this.dirty)
    const chunks = new Map<string, Edit[]>()
    for (const [k, [x, , z]] of changes) {
      const cx = chunk(x),
        cz = chunk(z)
      chunks.set(
        k,
        this.forChunk(cx, cz).filter(([u, , v]) => chunk(u) === cx && chunk(v) === cz),
      )
    }
    return {
      chunks,
      committed: () => {
        for (const [k, last] of changes) if (this.dirty.get(k) === last) this.dirty.delete(k)
      },
    }
  }

  snapshot() {
    return Array.from(this.all.values())
  }
}
