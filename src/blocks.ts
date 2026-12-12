// Stable indices in version 1 saves. Append new blocks rather than reordering.
export const blocks = [
  ['Air', '000000'],
  ['Grass', '7cbd40'],
  ['Dirt', '995d38'],
  ['Stone', '94919a'],
  ['Sand', 'f7d98e'],
  ['Water', '349de3'],
  ['Gravel', '817c79'],
  ['Planks', 'd79954'],
  ['Stone bricks', '858394'],
  ['Cobblestone', '747381'],
  ['Bricks', 'bf503b'],
  ['Log', '785034'],
  ['Sandstone', 'e6bf79'],
  ['Glass', 'a6e4f5'],
  ['Poppy', 'ff432d'],
  ['Tall grass', '65af32'],
  ['Glow crystal', 'ffc943'],
  ['Leaves', '4b992d'],
  ['Snow', 'f2f9ff'],
  ['Daisy', 'fffef3'],
  ['Pine', '236445'],
] as const
export const AIR = 0,
  GRASS = 1,
  DIRT = 2,
  STONE = 3,
  SAND = 4,
  WATER = 5,
  GRAVEL = 6,
  PLANK = 7,
  BRICK = 10,
  SANDSTONE = 12,
  LOG = 11,
  GLASS = 13,
  POPPY = 14,
  WEED = 15,
  CRYSTAL = 16,
  LEAVES = 17,
  SNOW = 18,
  DAISY = 19,
  PINE = 20
export const plant = (id: number) => id === POPPY || id === DAISY || id === WEED
// Reserved cell IDs, never inventory items. FILLED is submerged flow
// surrounded by lake water. FLOW is an unsupported falling column.
// FLOW + 1 ... FLOW + REACH are successively weaker horizontal flows.
export const FILLED = 239,
  FLOW = 240,
  REACH = 7
export const isFlow = (id: number) => id >= FILLED && id <= FLOW + REACH
export const isWater = (id: number) => id === WATER || isFlow(id)
export const solid = (id: number) => id !== AIR && !isWater(id) && !plant(id)
export const opaque = (id: number) => solid(id) && id !== GLASS
export const side = blocks.length,
  rings = side + 1
export function tile(id: number, dy: number) {
  if (id === GRASS) return dy === 1 ? GRASS : dy === -1 ? DIRT : side
  if (id === LOG && dy) return rings
  return id
}
