import './style.css'
import { feedbackMenu, hideFeedback } from './feedback/menu.ts'
import { mouseLook } from './look.ts'
import { Vector3 } from 'three'
import { logo } from './logo.ts'
import { icons } from './art.ts'
import { blocks, WATER } from './blocks.ts'
import { camera, renderer, draw, Landscape, highlight, burst } from './view.ts'
import { Movement, pick, intersects } from './player.ts'
import {
  create,
  parseSave,
  previewCopy,
  InvalidImport,
  shareable,
  limit,
  type Save,
} from './save.ts'

import { Writer, Conflict, UpgradeBlocked, load, list, insert } from './storage.ts'

let writer: Writer
const $ = (s: string) => document.querySelector<HTMLElement>(s)!
const canvas = renderer.domElement,
  screen = $('#screen'),
  hud = $('#hud'),
  moves = new Movement()
const paths: Record<string, string> = {
  new: 'M3 1h2v1h2v1h2v1h2v1h2v1h2v4h-2v1h-2v1H9v1H7v1H5v1H3Z',
  worlds: 'M1 3h6v2h8v9H1ZM3 7v5h10V7Z',
  controls: 'M0 3h16v10H0ZM2 5v2h2V5ZM5 5v2h2V5ZM8 5v2h2V5ZM11 5v2h3V5ZM4 9v2h8V9Z',
  settings:
    'M6 0h4v2h2V1h2v2h1v2h-1v1h2v4h-2v2h1v2h-3v-1h-2v3H6v-3H4v1H1v-2h1v-2H0V6h2V4H1V2h3v1h2ZM6 5v1H5v4h1v1h4v-1h1V6h-1V5Z',
  feedback: 'M0 1h16v11H8l-5 4v-4H0ZM3 4v2h10V4ZM3 8v1h7V8Z',
  full: 'M1 1h5v2H3v3H1ZM10 1h5v5h-2V3h-3ZM1 10h2v3h3v2H1ZM13 10h2v5h-5v-2h3Z',
}
const icon = (id: string) =>
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill-rule="evenodd" d="' +
  paths[id] +
  '"/></svg>'
const button = (id: string, name: string, primary = false, image = false) =>
  '<button id="' +
  id +
  '" class="' +
  (primary ? 'primary' : '') +
  '">' +
  (image ? icon(id) : '') +
  name +
  '</button>'
const click = (id: string, fn: () => void) => ($('#' + id).onclick = fn)
const title = logo()
const fav = document.createElement('link')
fav.rel = 'icon'
fav.href = icons[1]
document.head.append(fav)
let mode = 'home',
  world: Save | undefined,
  land: Landscape
let distance = 5,
  sensitivity = 5,
  stats = false
const settingsWarning =
  'Browser settings storage unavailable. Preferences will last for this tab only.'
function settingNumber(key: string, min: number, max: number) {
  const n = Number(localStorage.getItem('mycraft.' + key))
  return Number.isInteger(n) && n >= min && n <= max ? n : 5
}
function readSettings() {
  try {
    distance = settingNumber('distance', 3, 9)
    sensitivity = settingNumber('sensitivity', 1, 10)
    stats = localStorage.getItem('mycraft.stats') === 'true'
  } catch {
    toast(settingsWarning)
  }
}
let timer = 0
function toast(message: string) {
  $('#toast').textContent = message
  clearTimeout(timer)
  timer = window.setTimeout(() => ($('#toast').textContent = ''), 2800)
}
function panel(next: string, heading: string, content: string) {
  mode = next
  screen.className = ''
  hud.hidden = true
  moves.clear()
  look.reset()
  screen.innerHTML =
    '<section class="panel"><h1>' +
    heading +
    '</h1><div class="stack">' +
    content +
    '</div></section>'
}
function home() {
  if (world || !land) {
    land?.dispose()
    world = undefined
    land = new Landscape('Meadow', true)
    highlight()
  }
  mode = 'home'
  hud.hidden = true
  screen.className = 'home'
  screen.innerHTML =
    '<div id="menu"><img id="logo" alt="MyCraft" src="' +
    title +
    '"><div class="stack">' +
    button('new', 'New World', true, true) +
    button('worlds', 'My Worlds', false, true) +
    '<div class="row">' +
    button('controls', 'Controls', false, true) +
    button('settings', 'Settings', false, true) +
    '</div>' +
    button('feedback', 'Ideas & Feedback', false, true) +
    '</div></div><span id="version">v0.1 · Creative World</span><button id="full" aria-label="Toggle fullscreen">' +
    icon('full') +
    '</button>'
  click('new', () => newWorld())
  click('worlds', worlds)
  click('feedback', feedback)
  click('settings', settings)
  click('controls', controls)
  click('full', () => {
    if (document.fullscreenElement) document.exitFullscreen()
    else
      document.documentElement.requestFullscreen?.().catch(() => toast('Full screen unavailable'))
  })
}
function newWorld(seed = '') {
  panel(
    'new',
    'New World',
    '<form class="stack"><label>World name<input type="text" id="name" maxlength="40" required value="My World"></label><label>Seed<input type="text" id="seed" maxlength="64" placeholder="Random"></label><p>Use the same seed as a friend to explore the same landscape. Your builds stay in this browser until you export them.</p>' +
      button('start', 'Create World', true) +
      '</form>' +
      button('back', 'Back'),
  )
  const name = $('#name') as HTMLInputElement,
    field = $('#seed') as HTMLInputElement
  field.value = seed
  name.select()
  $('form').onsubmit = (e) => {
    e.preventDefault()
    if (!name.value.trim()) {
      name.focus()
      return
    }
    const value = field.value.trim() ? field.value : crypto.randomUUID().slice(0, 8)
    if (!shareable(value)) {
      toast('The seed contains unsupported characters.')
      return
    }
    start(create(name.value.trim(), value))
  }
  click('back', home)
}
function download(s: Save) {
  const file = new Blob([JSON.stringify(s)], { type: 'application/json' })
  if (file.size > limit) {
    toast('World exceeds the 16 MB sharing limit')
    return
  }
  const a = document.createElement('a')
  a.href = URL.createObjectURL(file)
  a.download = s.name.replace(/[^\w -]/g, '_') + '.mycraft'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
async function copySeed(s: Pick<Save, 'seed'>) {
  if (!shareable(s.seed)) {
    toast('This seed cannot be shared by link. Export the world as a file instead.')
    return
  }
  const url = new URL(location.href)
  url.searchParams.set('seed', s.seed)
  try {
    await navigator.clipboard.writeText(url.href)
    toast('Seed link copied · terrain only')
  } catch {
    prompt('Copy this seed link', url.href)
  }
}
async function worlds() {
  panel(
    'worlds',
    'My Worlds',
    '<div id="library">Loading…</div><p>Saved in this browser. Export a backup before clearing site data.</p><input hidden type="file" id="file" accept=".mycraft,application/json">' +
      button('import', 'Import World', true) +
      button('back', 'Back'),
  )
  const file = $('#file') as HTMLInputElement,
    library = $('#library')
  click('back', home)
  click('import', () => file.click())
  file.onchange = async () => {
    const f = file.files?.[0]
    if (!f) return
    try {
      if (f.size > limit) throw Error()
      const s = parseSave(await f.text())
      await insert(s)
      if (mode === 'worlds') worlds()
      toast('Imported as a separate copy')
    } catch (error) {
      toast(
        error instanceof InvalidImport
          ? 'Cannot import. ' + error.message
          : 'Cannot import. Check the file, size (16 MB max) and storage.',
      )
      file.value = ''
    }
  }
  try {
    const all = await list()
    library.textContent = all.length ? '' : 'No saved worlds yet.'
    for (const s of all.sort((a, b) => b.updated - a.updated)) {
      const el = document.createElement('div')
      el.className = 'world'
      el.innerHTML =
        '<h2></h2><p></p><div class="row"><button class="primary">Play</button><button>Export</button><button>Seed link</button></div>'
      el.querySelector('h2')!.textContent = s.name
      el.querySelector('p')!.textContent =
        new Date(s.updated).toLocaleDateString() + ' · Seed ' + s.seed
      const [play, send, link] = el.querySelectorAll('button')
      play.onclick = async () => {
        try {
          const { world, revision } = await load(s.id)
          // Preview flow lacked source permissions. Migrate a copy and
          // leave the original IndexedDB record available for export.
          const copy = previewCopy(world)
          if (copy) {
            await insert(copy)
            if (el.isConnected) {
              start(copy, 1)
              toast('Opened an upgraded copy. The original world is still in My Worlds.')
            }
          } else if (el.isConnected) start(world, revision)
        } catch {
          toast('Could not open this world.')
        }
      }
      send.onclick = async () => {
        try {
          download((await load(s.id)).world)
        } catch {
          toast('Could not export this world.')
        }
      }
      link.onclick = () => copySeed(s)
      library.append(el)
    }
  } catch (error) {
    library.textContent =
      error instanceof UpgradeBlocked
        ? error.message
        : 'Storage unavailable. Check browser permissions.'
  }
}
function controls() {
  panel(
    'controls',
    'Controls',
    '<div class="keys">' +
      [
        ['W A S D', 'Move'],
        ['Mouse', 'Look around'],
        ['Without capture', 'Click once, then move'],
        ['Space', 'Jump / fly up / swim'],
        ['Double Space', 'Toggle flight'],
        ['Shift / Ctrl', 'Sneak or descend / sprint'],
        ['Left / Right click', 'Break / place'],
        ['Middle click', 'Pick block'],
        ['1 – 9 / Wheel', 'Change slot'],
        ['E / Esc or P', 'Inventory / pause'],
      ]
        .map(([a, b]) => '<span>' + a + '</span><span>' + b + '</span>')
        .join('') +
      '</div>' +
      button('back', 'Back', true),
  )
  click('back', back)
}
function settings() {
  panel(
    'settings',
    'Settings',
    '<label>View distance · <span id="chunks"></span><input id="distance" type="range" min="3" max="9" value="' +
      distance +
      '"></label><label>Mouse sensitivity<input id="sensitivity" type="range" min="1" max="10" value="' +
      sensitivity +
      '"></label><label><input id="debug" type="checkbox" ' +
      (stats ? 'checked' : '') +
      '> Show FPS and coordinates</label>' +
      button('back', 'Done', true),
  )
  const update = () => {
    distance = +($('#distance') as HTMLInputElement).value
    sensitivity = +($('#sensitivity') as HTMLInputElement).value
    stats = ($('#debug') as HTMLInputElement).checked
    $('#chunks').textContent = distance + ' chunks'
    try {
      for (const [k, v] of Object.entries({ distance, sensitivity, stats }))
        localStorage.setItem('mycraft.' + k, String(v))
    } catch {
      toast(settingsWarning)
    }
  }
  $('#chunks').textContent = distance + ' chunks'
  screen.querySelectorAll('input').forEach((e) => (e.oninput = update))
  click('back', back)
}
function feedback() {
  panel('feedback', 'Ideas & Feedback', '')
  feedbackMenu($('.panel'), back)
}
function back() {
  if (world) pause()
  else home()
}
function bar() {
  if (!world) return
  const s = world
  $('#hotbar').innerHTML = s.bar
    .map(
      (id, i) =>
        '<div class="slot ' +
        (i === s.slot ? 'selected' : '') +
        '"><b>' +
        (i + 1) +
        '</b><img alt="' +
        blocks[id][0] +
        '" src="' +
        icons[id] +
        '"></div>',
    )
    .join('')
  $('#label').textContent =
    blocks[s.bar[s.slot]][0] + (s.bar[s.slot] === WATER ? ' · Target water' : '')
  $('#fly').textContent = s.player.flying ? 'Flying' : ''
}
function inventory() {
  if (!world) return
  const s = world
  panel(
    'inventory',
    'Creative Inventory',
    '<div id="grid"></div><div id="choice"></div>' + button('back', 'Back to Game', true),
  )
  const choice = $('#choice')
  const prompt = () =>
    (choice.textContent = 'Choose a block for slot ' + (s.slot + 1) + ' · 1–9 to switch')
  prompt()
  blocks.forEach(([name], id) => {
    if (!id) return
    const el = document.createElement('button')
    el.title = name
    el.innerHTML = '<img alt="' + name + '" src="' + icons[id] + '">'
    el.onmouseenter = () => (choice.textContent = name + ' → slot ' + (s.slot + 1))
    el.onmouseleave = prompt
    el.onclick = () => {
      s.bar[s.slot] = id
      resume()
    }
    $('#grid').append(el)
  })
  click('back', resume)
}
function snapshot() {
  return { ...world!, edits: land.edits.snapshot(), ...land.water.checkpoint() }
}
function conflict() {
  panel(
    'conflict',
    'Newer save found',
    '<p>Another tab saved this world. Keep your build in a separate world, or discard this tab’s changes and load the latest save.</p>' +
      button('copy', 'Save My Copy', true) +
      button('export', 'Export This Version') +
      button('reload', 'Discard & Reload'),
  )
  click('export', () => download(snapshot()))
  click('copy', async () => {
    const copy = snapshot()
    copy.id = crypto.randomUUID()
    copy.updated = Date.now()
    copy.name = copy.name.slice(0, 33) + ' (copy)'
    try {
      await insert(copy)
      home()
      toast('Saved as a separate world')
    } catch {
      toast('Cannot save copy. Export this version to keep it.')
    }
  })
  click('reload', async () => {
    try {
      const latest = await load(world!.id)
      start(latest.world, latest.revision)
    } catch {
      toast('Cannot reload. Export this version to keep it.')
    }
  })
}
async function persist() {
  if (!world || mode === 'conflict') return false
  const active = writer
  try {
    await active.save(world, land.edits, land.water)
    return true
  } catch (error) {
    if (active === writer && world) {
      if (error instanceof Conflict) conflict()
      else if (error instanceof UpgradeBlocked) toast(error.message)
      else toast('Save failed. Export your world before leaving.')
    }
    return false
  }
}
function pause() {
  if (!world) return
  panel(
    'pause',
    'Paused',
    '<div><h2></h2><p></p></div>' +
      button('resume', 'Resume', true) +
      '<div class="row">' +
      button('controls', 'Controls') +
      button('settings', 'Settings') +
      '</div><div class="row">' +
      button('export', 'Export World') +
      button('link', 'Seed link') +
      '</div>' +
      button('feedback', 'Ideas & Feedback') +
      button('quit', 'Save & Quit'),
  )
  $('h2').textContent = world.name
  $('p').textContent = 'Seed ' + world.seed
  click('resume', resume)
  click('feedback', feedback)
  click('settings', settings)
  click('controls', controls)
  click('export', () => download(snapshot()))
  click('link', () => copySeed(world!))
  click('quit', async () => {
    const active = writer
    if ((await persist()) && active === writer && mode === 'pause') home()
  })
  persist()
}
function start(s: Save, revision = 0) {
  writer = new Writer(revision)
  land.dispose()
  land = new Landscape(s.seed, false, s.edits, s)
  world = s
  s.version = 2
  delete s.channels
  delete s.operations
  delete s.water
  s.edits = [] // Landscape now owns the live edits.
  moves.velocity = 0
  moves.clear()
  highlight()
  resume()
  if (!revision) persist()
  toast('E  Inventory     ·     Esc  Pause     ·     Double Space  Fly')
}
function resume() {
  sample = performance.now()
  frames = 0
  mode = 'play'
  screen.innerHTML = ''
  hud.hidden = false
  bar()
  look.begin()
}
addEventListener('blur', () => {
  if (mode === 'play') pause()
})
addEventListener('pageshow', (event) => {
  if (event.persisted && mode === 'feedback') feedback()
})
addEventListener('pagehide', () => {
  hideFeedback()
  if (mode === 'play' || mode === 'inventory') persist()
})
setInterval(() => {
  if (mode === 'play') persist()
}, 4000)
addEventListener('keydown', (e) => {
  if (mode === 'conflict' || e.metaKey || e.altKey) return
  if (e.repeat) {
    if (mode === 'play') e.preventDefault()
    return
  }
  if (e.code === 'Escape' || (e.code === 'KeyP' && (mode === 'play' || mode === 'pause'))) {
    if (mode === 'play') pause()
    else if (mode === 'inventory' || mode === 'pause') resume()
    else if (mode === 'feedback') $('#back').click()
    else back()
    return
  }
  if (!world || !['play', 'inventory'].includes(mode)) return
  e.preventDefault()
  if (e.code === 'KeyE') {
    if (mode === 'play') inventory()
    else resume()
    return
  }
  if (/^[1-9]$/.test(e.key)) {
    world.slot = Number(e.key) - 1
    if (mode === 'inventory') inventory()
    else bar()
  }
  if (mode !== 'play') return
  moves.keys.add(e.code)
  if (e.code === 'Space') {
    moves.jump(world.player, performance.now())
    bar()
  }
})
addEventListener('keyup', (e) => moves.keys.delete(e.code))
function turn(dx: number, dy: number) {
  if (!world || mode !== 'play') return
  const p = world.player
  p.yaw = (p.yaw - dx * sensitivity * 0.0004) % (Math.PI * 2)
  p.pitch = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, p.pitch - dy * sensitivity * 0.0004))
}
canvas.onwheel = (e) => {
  if (!world || mode !== 'play') return
  world.slot = (world.slot + Math.sign(e.deltaY) + 9) % 9
  bar()
}
canvas.oncontextmenu = (e) => e.preventDefault()
const direction = new Vector3()
const target = () =>
  pick(
    land,
    camera.position.toArray(),
    camera.getWorldDirection(direction).toArray(),
    world?.bar[world.slot] === WATER,
  )
function interact(button: number) {
  if (!world || mode !== 'play') return
  const hit = target()
  if (!hit) return
  const {
    point: [x, y, z],
    previous: [u, v, w],
    id,
  } = hit
  if (button === 0 && land.set(x, y, z, 0)) burst(x, y, z, id)
  if (button === 1) {
    world.bar[world.slot] = id
    bar()
  }
  if (button === 2 && !intersects(world.player, u, v, w)) land.set(u, v, w, world.bar[world.slot])
}
const look = mouseLook(canvas, {
  playing: () => mode === 'play',
  turn,
  interact,
  pause,
  hint: $('#look-hint'),
})
readSettings()
home()
const seed = new URL(location.href).searchParams.get('seed')
if (seed) newWorld(seed.slice(0, 64))
let previous = performance.now(),
  sample = previous,
  frames = 0,
  fps = 0
function frame(now: number) {
  requestAnimationFrame(frame)
  const dt = Math.min(0.08, (now - previous) / 1000)
  previous = now
  if (!world) {
    camera.position.set(0, 34.2, 12)
    camera.rotation.set(-0.13, 0, 0, 'YXZ')
    land.stream(0, 12, 8)
    draw(0.25, 8, dt, false, true)
    return
  }
  if (mode !== 'play') return
  look.update(dt)
  const p = world.player
  land.stream(p.x, p.z, distance)
  land.updateWater(dt)
  if (land.chunks.size >= 9) {
    moves.update(land, p, dt)
    world.time = (world.time + dt / 900) % 1
  }
  camera.position.set(p.x, p.y + 1.62, p.z)
  camera.rotation.set(p.pitch, p.yaw, 0, 'YXZ')
  highlight(target()?.point)
  draw(world.time, distance, dt, land.submerged())
  frames++
  if (now - sample > 600) {
    fps = Math.round((frames * 1000) / (now - sample))
    sample = now
    frames = 0
  }
  $('#stats').textContent = stats
    ? fps + ' FPS · XYZ ' + [p.x, p.y, p.z].map(Math.floor).join('  ')
    : ''
}
requestAnimationFrame(frame)
