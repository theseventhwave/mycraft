import * as T from 'three'
import { atlas } from './art.ts'
import { Changes, Terrain, chunk, HEIGHT, index, key, random, SIZE, type Edit } from './world.ts'
import { Water, type WaterState } from './water.ts'
import { blocks, WATER, isWater } from './blocks.ts'
import { mesh, MeshQueue, underwater } from './mesh.ts'
import Worker from './generate.worker.ts?worker'

export const renderer = new T.WebGLRenderer({ antialias: false })
document.body.prepend(renderer.domElement)
export const camera = new T.PerspectiveCamera(68, 1, 0.04, 480)
camera.rotation.order = 'YXZ'
const scene = new T.Scene()
const fog = new T.Fog(0xcceaff, 50, 100)
scene.fog = fog
export function resize() {
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5))
  renderer.setSize(innerWidth, innerHeight)
}
resize()
addEventListener('resize', resize)
const texture = new T.CanvasTexture(atlas)
texture.colorSpace = T.SRGBColorSpace
texture.magFilter = T.NearestFilter
texture.minFilter = T.NearestMipmapLinearFilter
texture.anisotropy = 4
const material = new T.MeshBasicMaterial({
  map: texture,
  vertexColors: true,
  alphaTest: 0.45,
  side: T.DoubleSide,
})
// Crystals keep their daytime brightness after sundown.
material.onBeforeCompile = (shader) => {
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <color_fragment>',
    `
 #include <color_fragment>
 if (vColor.r > 1.1) diffuseColor.rgb /= diffuse;
 `,
  )
}
const glass = material.clone()
glass.transparent = true
glass.opacity = 0.71
glass.depthWrite = false
glass.side = T.DoubleSide
glass.alphaTest = 0
glass.forceSinglePass = true
const sky = new T.Mesh(
  new T.SphereGeometry(340, 32, 32),
  new T.ShaderMaterial({
    side: T.BackSide,
    depthWrite: false,
    uniforms: {
      horizon: { value: fog.color },
      top: { value: new T.Color() },
      sun: { value: new T.Vector3() },
    },
    vertexShader:
      'varying vec3 v;void main(){v=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `varying vec3 v;uniform vec3 horizon,top,sun;
 void main(){
 vec3 ray=normalize(v);
 vec3 color=mix(horizon,top,pow(clamp(ray.y*1.65,0.,1.),.65));
 float r=distance(sun,ray);
 color+=vec3(1.,.76,.37)*(.52*exp(-6.*r)+1.2*exp(-20.*r));
 gl_FragColor=vec4(color,1.);
 #include <colorspace_fragment>
 }`,
  }),
)
sky.renderOrder = -10
const cube = new T.BoxGeometry(1, 1, 1)
const sun = new T.Mesh(cube, new T.MeshBasicMaterial({ color: 0xfffbd7, fog: false }))
sun.scale.set(18, 18, 1)
const moon = sun.clone()
moon.material = sun.material.clone()
moon.material.color.set(0xe2ecff)
moon.scale.setScalar(11)
const clouds = new T.InstancedMesh(cube, new T.MeshBasicMaterial({ fog: false }), 150)
const rng = random('sky')
const cloudData = Array.from({ length: 50 }, () => [
  rng() * 460 - 230,
  43 + Math.round(rng() * 6) * 4,
  rng() * 460 - 230,
  10 + Math.round(rng() * 20),
])
const dummy = new T.Object3D()
clouds.frustumCulled = false
const outline = new T.LineSegments(
  new T.EdgesGeometry(cube),
  new T.LineBasicMaterial({ color: 0x182434 }),
)
outline.scale.setScalar(1.005)
outline.visible = false
export function highlight(hit?: number[]) {
  outline.visible = !!hit
  if (hit) outline.position.set(hit[0] + 0.5, hit[1] + 0.5, hit[2] + 0.5)
}
scene.add(sky, clouds, sun, moon, outline)
const debris: T.Mesh<T.BoxGeometry, T.MeshBasicMaterial>[] = []
export function burst(x: number, y: number, z: number, id: number) {
  for (let i = 0; i < 11; i++) {
    const bit = new T.Mesh(cube, new T.MeshBasicMaterial({ color: '#' + blocks[id][1] }))
    bit.position.set(x + Math.random(), y + Math.random(), z + Math.random())
    bit.scale.setScalar(0.1 + Math.random() * 0.09)
    bit.userData.velocity = new T.Vector3(
      Math.random() * 3 - 1.5,
      Math.random() * 4,
      Math.random() * 3 - 1.5,
    )
    debris.push(bit)
    scene.add(bit)
  }
}
const night = new T.Color(0x23345b),
  day = new T.Color(0xc5e9ff),
  dusk = new T.Color(0xffad76)
let drift = 0
export function draw(time: number, distance: number, dt: number, underwater = false, menu = false) {
  const angle = time * 2 * Math.PI,
    altitude = Math.sin(angle)
  const daylight = T.MathUtils.smoothstep(altitude, -0.23, 0.3)
  const sunset = Math.max(0, 1 - Math.abs(altitude) * 4)
  const dir = sky.material.uniforms.sun.value
  dir.set(menu ? 0.64 : Math.cos(angle), menu ? 0.31 : altitude, -1).normalize()
  sky.position.copy(camera.position)
  sun.position.copy(dir).multiplyScalar(192).add(camera.position)
  sun.lookAt(camera.position)
  moon.position.copy(dir).multiplyScalar(-192).add(camera.position)
  fog.color
    .copy(night)
    .lerp(day, daylight)
    .lerp(dusk, sunset * 0.84)
  sky.material.uniforms.top.value.set(0x101530).lerp(new T.Color(0x3398ef), daylight)
  if (underwater) fog.color.set(0x278acf)
  fog.far = underwater ? 18 : distance * SIZE - 2
  fog.near = underwater ? 0.1 : fog.far * (menu ? 0.23 : 0.42)
  material.color.setRGB(0.16 + 0.84 * daylight, 0.21 + 0.79 * daylight, 0.34 + 0.66 * daylight)
  glass.color.copy(material.color)
  clouds.material.color.copy(fog.color).lerp(new T.Color(0xffffff), daylight * 0.93)
  drift += dt * 1.1
  for (let i = 0; i < cloudData.length; i++) {
    const [x, y, z, w] = cloudData[i]
    for (let k = 0; k < 3; k++) {
      dummy.position.set(((x + 230 + drift) % 460) - 230 + k * 6, y - 14, z + k * 4)
      dummy.scale.set(w - k * 3, 2.8, 9)
      dummy.updateMatrix()
      clouds.setMatrixAt(3 * i + k, dummy.matrix)
    }
  }
  clouds.position.copy(camera.position)
  clouds.instanceMatrix.needsUpdate = true
  for (let i = debris.length - 1; i >= 0; i--) {
    const bit = debris[i]
    bit.position.addScaledVector(bit.userData.velocity, dt)
    bit.userData.velocity.y -= 18 * dt
    bit.scale.addScalar(-dt * 0.38)
    if (bit.scale.x <= 0 || menu) {
      scene.remove(bit)
      bit.material.dispose()
      debris.splice(i, 1)
    }
  }
  renderer.render(scene, camera)
}

type Chunk = { cells: Uint8Array; original?: Uint8Array; object: T.Mesh }
type Job = {
  x: number
  z: number
  cells: Uint8Array
  original?: Uint8Array
  g: ReturnType<typeof mesh>
}
export class Landscape {
  chunks = new Map<string, Chunk>()
  edits = new Changes()
  worker = new Worker()
  queue: { x: number; z: number; d: number }[] = []
  pending = ''
  last = ''
  private stale = false
  private dirty = new MeshQueue()
  private elapsed = 0
  readonly water: Water
  private terrain: Terrain
  constructor(
    readonly seed: string,
    readonly panorama = false,
    edits: Edit[] = [],
    state: WaterState = {},
  ) {
    this.water = new Water(state)
    this.terrain = new Terrain(seed, panorama)
    for (const e of edits) this.edits.record(e, true)
    this.worker.onmessage = ({ data }: { data: Job }) => {
      const { x, z, cells, original, g } = data
      this.pending = ''
      if (!this.stale) {
        this.install(x, z, cells, g, original)
        this.water.loaded(x, z)
      } else this.last = ''
      this.next()
    }
  }
  private install(x: number, z: number, cells: Uint8Array, g: Job['g'], original?: Uint8Array) {
    const geometry = new T.BufferGeometry()
    geometry.setAttribute('position', new T.BufferAttribute(g.pos, 3))
    geometry.setAttribute('uv', new T.BufferAttribute(g.uv, 2))
    geometry.setAttribute('color', new T.BufferAttribute(g.color, 3))
    geometry.setIndex(new T.BufferAttribute(g.indices, 1))
    if (g.count) geometry.addGroup(0, g.count, 0)
    if (g.indices.length > g.count) geometry.addGroup(g.count, g.indices.length - g.count, 1)
    const object = new T.Mesh(geometry, [material, glass])
    object.position.set(x * SIZE, 0, z * SIZE)
    scene.add(object)
    this.chunks.set(key(x, z), { cells, object, original })
  }
  private next() {
    if (this.pending || !this.queue.length) return
    const { x, z } = this.queue.shift()!
    this.pending = key(x, z)
    this.stale = false
    const edits = this.edits.forChunk(x, z)
    this.worker.postMessage({ x, z, seed: this.seed, panorama: this.panorama, edits })
  }
  stream(px: number, pz: number, r: number) {
    const cx = chunk(px),
      cz = chunk(pz),
      signature = key(cx, cz) + ':' + r
    if (this.last === signature) return
    this.last = signature
    this.queue = []
    for (const [k, c] of this.chunks) {
      if (Math.hypot(c.object.position.x / SIZE - cx, c.object.position.z / SIZE - cz) > r + 1.5) {
        this.water.unloaded(k, c.cells, c.original)
        this.remove(k, c)
      }
    }
    for (let x = cx - r - 1; x <= cx + r + 1; x++)
      for (let z = cz - r - 1; z <= cz + r + 1; z++) {
        const d = Math.hypot(x - cx, z - cz)
        if (d > r + 1 || this.chunks.has(key(x, z)) || key(x, z) === this.pending) continue
        if (this.panorama && (z > cz || Math.abs(x - cx) > 2 + (cz - z) * 1.5)) continue
        this.queue.push({ x, z, d })
      }
    this.queue.sort((a, b) => a.d - b.d)
    this.next()
  }
  get(x: number, y: number, z: number) {
    if (y < 0) return 3
    if (y >= HEIGHT) return 0
    const id = this.chunks.get(key(chunk(x), chunk(z)))?.cells[index(x & 15, y, z & 15)] ?? 3
    return isWater(id) ? WATER : id
  }
  set(x: number, y: number, z: number, id: number) {
    if (y < 0 || y >= HEIGHT || !this.chunks.has(key(chunk(x), chunk(z)))) return false
    const before = this.chunks.get(key(chunk(x), chunk(z)))!.cells[index(x & 15, y, z & 15)]
    if (before === id) return true
    this.write([x, y, z, id], true)
    this.water.changed(x, y, z, before, id)
    return true
  }
  updateWater(dt: number) {
    if (this.water.active) {
      if (!this.water.busy) this.elapsed += dt
      if (this.water.busy || this.elapsed >= 0.1) {
        if (!this.water.busy) this.elapsed -= 0.1
        // Resume at the next frame rather than waiting another physics tick.
        this.water.step(
          this.chunks,
          (cx, cz) => this.terrain.generateChunk(cx, cz, this.edits.forChunk(cx, cz)),
          (edit, base) => this.write(edit, false, base),
          4096,
          performance.now() + 3,
        )
      }
    } else this.elapsed = 0
    // Many cells can change in one wave. Bound geometry work per frame.
    this.dirty.rebuild(this.rebuild)
  }
  private write(edit: Edit, player = false, base?: number) {
    const [x, y, z, id] = edit
    const owner = this.chunks.get(key(chunk(x), chunk(z)))
    if (owner) owner.original ??= owner.cells.slice()
    this.edits.write(edit, base ?? owner!.original![index(x & 15, y, z & 15)])
    for (let i = chunk(x - 1); i <= chunk(x + 1); i++)
      for (let j = chunk(z - 1); j <= chunk(z + 1); j++) {
        const k = key(i, j)
        if (k === this.pending) this.stale = true
        const c = this.chunks.get(k)
        if (!c) continue
        c.original ??= c.cells.slice()
        c.cells[index(x - i * SIZE, y, z - j * SIZE)] = id
        this.dirty.add(k, player)
      }
  }
  private rebuild = (k: string) => {
    const c = this.chunks.get(k)!
    const { x, z } = c.object.position
    this.remove(k, c)
    this.install(x / SIZE, z / SIZE, c.cells, mesh(c.cells), c.original)
  }
  remove(k: string, c: Chunk) {
    scene.remove(c.object)
    c.object.geometry.dispose()
    this.dirty.delete(k)
    this.chunks.delete(k)
  }
  dispose() {
    this.worker.terminate()
    for (const [k, c] of this.chunks) this.remove(k, c)
  }
  submerged() {
    const { x, y, z } = camera.position
    const region = this.chunks.get(key(chunk(x), chunk(z)))
    return !!region && underwater(region.cells, x, y, z)
  }
}
