// Draw the title in a small pixel grid, including highlights, bevels and the sprout.
const glyphs = [
  ['1100011', '1110111', '1111111', '1111111', '1101011', '1100011', '1100011', '1100011'],
  ['110011', '110011', '110011', '011110', '001100', '001100', '001100', '001100'],
  ['011111', '111111', '110000', '110000', '110000', '110000', '111111', '011111'],
  ['111110', '111111', '110011', '111111', '111110', '110111', '110011', '110011'],
  ['011110', '111111', '110011', '110011', '111111', '111111', '110011', '110011'],
  ['111111', '111111', '110000', '111110', '111110', '110000', '110000', '110000'],
  ['111111', '111111', '001100', '001100', '001100', '001100', '001100', '001100'],
]
export function logo() {
  const c = document.createElement('canvas')
  c.width = 204
  c.height = 64
  const g = c.getContext('2d')!
  const pixels: number[][] = []
  let x = 4
  for (const letter of glyphs) {
    letter.forEach((row, j) =>
      [...row].forEach((v, i) => {
        if (v === '1') pixels.push([x + i * 4, 16 + j * 4])
      }),
    )
    x += 4 * (letter[0].length + 1)
  }
  for (const [i, j] of pixels) {
    g.fillStyle = '#142034'
    g.fillRect(i - 3, j - 3, 10, 18)
  }
  for (const [i, j] of pixels) {
    g.fillStyle = '#634344'
    g.fillRect(i, j + 6, 4, 6)
    g.fillStyle = '#af7651'
    g.fillRect(i, j + 4, 4, 5)
  }
  const paint = g.createLinearGradient(0, 16, 0, 48)
  paint.addColorStop(0, '#fffef0')
  paint.addColorStop(0.64, '#fff4d3')
  paint.addColorStop(0.65, '#ffe7b6')
  paint.addColorStop(1, '#ffd494')
  for (const [i, j] of pixels) {
    g.fillStyle = paint
    g.fillRect(i, j, 4, 4)
    if (!pixels.some(([a, b]) => a === i && b === j - 4)) {
      g.fillStyle = '#ffffff'
      g.fillRect(i, j, 4, 2)
    }
    if (!pixels.some(([a, b]) => a === i && b === j + 4)) {
      g.fillStyle = '#de995e'
      g.fillRect(i, j + 2, 4, 2)
    }
  }
  const leaf = [
    '         ######',
    '        #yyyyg#',
    ' ##### #yygggd#',
    ' #yyyg#yggddd#',
    ' #yggg#gdd###',
    '  #dddg###',
    '   ###g#',
    '     #d#',
  ]
  const colors: Record<string, string> = {
    '#': '#17293a',
    y: '#cbfa54',
    g: '#78cf34',
    d: '#378448',
  }
  leaf.forEach((row, y) =>
    [...row].forEach((v, i) => {
      if (v !== ' ') {
        g.fillStyle = colors[v]
        g.fillRect(0 + i * 2, 0 + y * 2, 2, 2)
      }
    }),
  )
  return c.toDataURL()
}
