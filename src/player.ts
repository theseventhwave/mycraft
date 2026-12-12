import { solid, WATER } from './blocks.ts'
import { HEIGHT } from './world.ts'
import type { Player } from './save.ts'

type MapRead = { get: (x: number, y: number, z: number) => number }
const radius = 0.3,
  body = 1.8
export function intersects(p: Player, x: number, y: number, z: number) {
  return (
    x + 1 > p.x - radius &&
    x < p.x + radius &&
    y + 1 > p.y &&
    y < p.y + body &&
    z + 1 > p.z - radius &&
    z < p.z + radius
  )
}
export const maxFlightHeight = HEIGHT + 25
export function blocked(world: MapRead, p: Player) {
  if (p.y < 0 || p.y > maxFlightHeight || Math.abs(p.x) > 999990 || Math.abs(p.z) > 999990)
    return true
  for (let x = Math.floor(p.x - radius); x < p.x + radius; x++)
    for (let y = Math.floor(p.y); y < p.y + body; y++)
      for (let z = Math.floor(p.z - radius); z < p.z + radius; z++)
        if (solid(world.get(x, y, z))) return true
  return false
}
export class Movement {
  keys = new Set<string>()
  velocity = 0
  space = -Infinity
  private jumpQueued = false
  clear() {
    this.jumpQueued = false
    this.keys.clear()
    this.space = -Infinity
  }
  jump(p: Player, now: number) {
    if (now - this.space < 300) {
      p.flying = !p.flying
      this.velocity = 0
      this.space = -Infinity
      this.jumpQueued = false
    } else {
      this.space = now
      this.jumpQueued = !p.flying
    }
  }
  update(world: MapRead, p: Player, dt: number) {
    const held = (s: string) => Number(this.keys.has(s))
    const sneak = held('ShiftLeft') || held('ShiftRight')
    const forward = held('KeyW') - held('KeyS'),
      right = held('KeyD') - held('KeyA')
    const swimming = () => world.get(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z)) === WATER
    const jump = this.jumpQueued || held('Space')
    this.jumpQueued = false
    const speed =
      (p.flying ? 10 : sneak ? 1.9 : swimming() ? 3 : 5) *
      (held('ControlLeft') || held('ControlRight') ? 1.65 : 1)
    const stride = speed / Math.max(1, Math.hypot(forward, right))
    const dx = (right * Math.cos(p.yaw) - forward * Math.sin(p.yaw)) * stride
    const dz = (-forward * Math.cos(p.yaw) - right * Math.sin(p.yaw)) * stride
    // Small steps keep the collider from tunnelling through single blocks.
    const steps = Math.max(1, Math.ceil(dt / 0.01))
    for (let k = 0; k < steps; k++) {
      const delta = dt / steps
      const grounded = blocked(world, { ...p, y: p.y - 0.025 })
      if (p.flying) this.velocity = (held('Space') - sneak) * speed
      else if (swimming()) {
        // Keep swimming until the feet clear water. Give a surface kick
        // against a bank, with the usual per-axis ceiling collision checks.
        const nearSurface =
          p.y % 1 > 0.75 &&
          world.get(Math.floor(p.x), Math.floor(p.y) + 1, Math.floor(p.z)) !== WATER
        const bank = nearSurface && blocked(world, { ...p, x: p.x + dx * 0.08, z: p.z + dz * 0.08 })
        this.velocity = jump ? (bank ? 8.5 : 4) : -2
      } else if (grounded && jump && this.velocity <= 0) this.velocity = 8.5
      else this.velocity = Math.max(-32, this.velocity - 26 * delta)
      const move = (axis: 'x' | 'y' | 'z', amount: number) => {
        const before = p[axis]
        p[axis] += amount
        if (blocked(world, p)) {
          p[axis] = before
          if (axis === 'y') {
            if (amount < 0) p.y = Math.floor(before + 0.5)
            this.velocity = 0
          }
        } else if (
          axis !== 'y' &&
          sneak &&
          !p.flying &&
          grounded &&
          !blocked(world, { ...p, y: p.y - 0.08 })
        )
          p[axis] = before
      }
      move('x', dx * delta)
      move('z', dz * delta)
      move('y', this.velocity * delta)
      p.y = Math.min(maxFlightHeight, p.y)
    }
  }
}
// Walk the voxel grid in ray order to pick the exact entry face.
export function pick(world: MapRead, origin: number[], direction: number[], includeWater = false) {
  const point = origin.map(Math.floor),
    sign = direction.map(Math.sign)
  const step = direction.map((n) => Math.abs(1 / n))
  const next = step.map((n, i) =>
    sign[i] === 0 ? Infinity : Math.abs(point[i] + Number(sign[i] > 0) - origin[i]) * n,
  )
  let previous = point.slice()
  for (;;) {
    const axis = next.indexOf(Math.min(...next))
    if (next[axis] > 7) return
    previous = point.slice()
    point[axis] += sign[axis]
    next[axis] += step[axis]
    if (point[1] < 0) return
    const id = world.get(point[0], point[1], point[2])
    if (id && (includeWater || id !== WATER)) return { point, previous, id }
  }
}
