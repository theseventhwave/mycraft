import * as B from './blocks.ts'
import { random } from './world.ts'
export const atlas = document.createElement('canvas')
atlas.width = 128
atlas.height = 64
const ctx = atlas.getContext('2d')!
const rng = random('MyCraft art')
for (let id = 1; id <= B.rings; id++) {
  ctx.save()
  ctx.translate((id % 8) * 16, Math.floor(id / 8) * 16)
  function pixel(x: number, y: number, hex: string, w = 1, h = 1, shade = 0) {
    const n = parseInt(hex, 16)
    ctx.fillStyle =
      'rgb(' + [(n >> 16) + shade, ((n >> 8) & 255) + shade, (n & 255) + shade].join(',') + ')'
    ctx.fillRect(x, y, w, h)
  }
  const color = B.blocks[id]?.[1] ?? 'ab7444'
  for (let y = 0; y < 16; y++)
    for (let x = 0; x < 16; x++) {
      let c: string = color,
        s = Math.floor((rng() - 0.5) * 29)
      if (id === B.side) c = y < 3 + Math.floor(3 * Math.sin(x * 35) ** 2) ? '79b940' : '995d38'
      if (id === B.rings)
        c = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5)) % 3 < 1 ? 'a46737' : 'dca461'
      if (id === B.LOG) s += Math.floor(Math.sin(x * 4) * 25)
      if ([7, 8, 10, 12].includes(id)) {
        const a = (x + Math.floor(y / 4) * 4) % 8
        s += y % 4 === 0 || !a ? -40 : y % 4 === 1 ? 19 : 0
        if (id === 10 && (!a || y % 4 === 0)) c = 'f9c393'
      }
      if (id === 9) s += (x + Math.floor(y / 5) * 3) % 6 === 0 || y % 5 === 0 ? -42 : 9
      if (id === B.GRASS || id === B.LEAVES || id === B.PINE)
        s += Math.floor(Math.sin((x >> 1) * 982 + (y >> 1) * 57) * 17)
      if (id === B.GRAVEL) s *= 2
      if (id === B.WATER) s = (rng() - 0.5) * 8 + (y % 6 === 2 && x % 10 <= 4 ? 14 : 0)
      if (id === B.CRYSTAL) {
        if (Math.min(x, y, 15 - x, 15 - y) === 0) c = '8c4922'
        else if (x + y < 10 || (x + y > 12 && x + y < 17)) c = 'ffdf71'
      }
      if (id === B.GLASS && x * y && x !== 15 && y !== 15) {
        if ((x + y) % 13 !== 4) continue
        c = 'e2ffff'
      }
      if (B.plant(id)) continue
      pixel(x, y, c, 1, 1, s)
    }
  if (id === B.WEED) {
    for (let i = 0; i < 16; i++) {
      const h = 3 + Math.floor(rng() * 10)
      pixel(i, 16 - h, '76bd34', 1, h, rng() * 50 - 30)
    }
  } else if (B.plant(id)) {
    pixel(7, 6, '3c8627', 2, 10)
    pixel(4, 10, '6fba28', 3, 2)
    pixel(9, 12, '58a82b', 3, 2)
    pixel(4, 4, color, 8, 3)
    pixel(6, 2, color, 4, 7)
    pixel(7, 4, 'ffbd1e', 2, 3)
  }
  ctx.restore()
}
export function icon(id: number) {
  const c = document.createElement('canvas')
  c.width = c.height = 48
  const p = c.getContext('2d')!
  p.imageSmoothingEnabled = false
  function face(
    i: number,
    a: number,
    b: number,
    d: number,
    e: number,
    x: number,
    y: number,
    shadow = 0,
  ) {
    p.setTransform(a, b, d, e, x, y)
    p.drawImage(atlas, (i % 8) * 16, Math.floor(i / 8) * 16, 16, 16, 0, 0, 16, 16)
    p.fillStyle = 'rgba(14,12,35,' + shadow + ')'
    p.fillRect(0, 0, 16, 16)
  }
  if (B.plant(id)) face(id, 2.6, 0, 0, 2.6, 3, 3)
  else {
    face(B.tile(id, 0), 1.25, 0.625, 0, 1.45, 4, 12, 0.12)
    face(B.tile(id, 0), 1.25, -0.625, 0, 1.45, 24, 22, 0.35)
    face(B.tile(id, 1), 1.25, 0.625, -1.25, 0.625, 24, 2)
  }
  return c.toDataURL()
}
export const icons = B.blocks.map((_, id) => icon(id))
