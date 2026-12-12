import { Terrain, type Edit } from './world.ts'
import { mesh } from './mesh.ts'
let terrain: Terrain
self.onmessage = ({
  data,
}: {
  data: { seed: string; panorama: boolean; x: number; z: number; edits: Edit[] }
}) => {
  const { seed, panorama, x, z, edits } = data
  terrain ??= new Terrain(seed, panorama)
  const { cells, original } = terrain.generateChunk(x, z, edits)
  const g = mesh(cells, original)
  self.postMessage(
    { x, z, cells, original, g },
    {
      transfer: [
        cells.buffer,
        ...(original ? [original.buffer] : []),
        g.pos.buffer,
        g.uv.buffer,
        g.indices.buffer,
        g.color.buffer,
      ],
    },
  )
}
