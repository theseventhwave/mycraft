// Run against the production preview. The profile is temporary and independent
// of the developer's browser, including across the restart below.
import { chromium } from 'playwright'
import { testTrackpad } from './trackpad.mjs'
import { isFlow, FLOW, BRICK } from '../src/blocks.ts'
import { parseSave } from '../src/save.ts'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
const base = 'http://127.0.0.1:4173/mycraft/'
const dir = await mkdtemp(join(tmpdir(), 'mycraft-test-'))
const options = { headless: true, channel: process.env.CHROME_CHANNEL }
const start = () => chromium.launchPersistentContext(join(dir, 'profile'), options)
const errors = []
const waterOnly = process.argv.includes('--water')
// No OS pointer capture during the water and persistence suite.
async function aim(p) {
  if (!waterOnly) return p.waitForFunction(() => !!document.pointerLockElement)
  await p.waitForSelector('#look-hint')
  await p.locator('canvas').click({ position: { x: 600, y: 350 } })
}
const visit = async (ctx) => {
  if (waterOnly) await denyCapture(ctx)
  const p = ctx.pages()[0] ?? (await ctx.newPage())
  p.setDefaultTimeout(6000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(base)
  return p
}
const data = async (p) =>
  p.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('mycraft-v1')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const tx = open.result.transaction(['worlds', 'chunks', 'water', 'channels'])
          const headers = tx.objectStore('worlds').getAll()
          const records = tx.objectStore('chunks').getAll()
          const keys = tx.objectStore('chunks').getAllKeys()
          const water = tx.objectStore('water').getAll()
          const channels = tx.objectStore('channels').getAll()
          const waterKeys = tx.objectStore('water').getAllKeys()
          const channelKeys = tx.objectStore('channels').getAllKeys()
          tx.onabort = () => reject(tx.error)
          tx.oncomplete = () => {
            open.result.close()
            resolve(
              headers.result.map((h) => ({
                ...h,
                channels: channels.result
                  .filter((_, i) => channelKeys.result[i][0] === h.id)
                  .flat(),
                water: water.result.filter((_, i) => waterKeys.result[i][0] === h.id).flat(),
                edits: records.result.filter((_, i) => keys.result[i][0] === h.id).flat(),
              })),
            )
          }
        }
      }),
  )
async function testWater(browser) {
  const ctx = await browser.newContext()
  await ctx.addInitScript(() => {
    localStorage.setItem('mycraft.stats', 'true')
    localStorage.setItem('mycraft.distance', '3')
  })
  const p = await visit(ctx)
  const play = async () => {
    await p.locator('.world button.primary').first().click()
    await aim(p)
    await p.waitForSelector('#toast:empty', { state: 'attached' })
  }
  const quit = async () => {
    await p.keyboard.press('Escape')
    await p.click('#quit')
    await p.waitForSelector('#new')
    const [s] = await data(p)
    return parseSave(JSON.stringify(s))
  }
  const click = async (button) => {
    await p.mouse.down({ button })
    await p.mouse.up({ button })
  }
  await p.click('#worlds')
  await p.setInputFiles('#file', 'docs/playtest/waterworks.mycraft')
  await play()
  // Break the brick gate, then save before the waterfall has reached the pool.
  await click('left')
  const partial = await quit()
  assert.ok(partial.water.length || partial.operations.length)
  await p.reload()
  await p.click('#worlds')
  await play()
  await p.evaluate(() => {
    window.frameGaps = []
    window.inputGaps = []
    // Measure event timestamp to the next animation callback, including
    // dispatch delay. This excludes display scanout and hardware latency.
    const onInput = (e) => {
      requestAnimationFrame(() => window.inputGaps.push(performance.now() - e.timeStamp))
    }
    addEventListener('keydown', onInput)
    addEventListener('keyup', onInput)
    let last = performance.now()
    const sample = () => {
      const now = performance.now()
      window.frameGaps.push(now - last)
      last = now
      window.sampler = requestAnimationFrame(sample)
    }
    window.sampler = requestAnimationFrame(sample)
  })
  // Rise above trees before flying beyond the streaming radius and back.
  const travel = async (key, axis, goal, direction) => {
    await p.keyboard.down(key)
    await p.waitForFunction(
      ([axis, goal, direction]) => {
        const coordinates = document
          .querySelector('#stats')
          .textContent.split('XYZ ')[1]
          .trim()
          .split(/\s+/)
        return (Number(coordinates[axis]) - goal) * direction >= 0
      },
      [axis, goal, direction],
      { timeout: 20000 },
    )
    await p.keyboard.up(key)
  }
  await p.keyboard.down('Control')
  await travel('Space', 1, 65, 1)
  await travel('w', 2, -82, -1)
  await travel('s', 2, 18, 1)
  await p.keyboard.up('Control')
  // Wait for a complete autosave after travelling beyond the stream.
  const finish = Date.now() + 20000
  while (Date.now() < finish) {
    const [current] = await data(p)
    if (
      !current.water.length &&
      !current.operations.length &&
      current.edits.filter((e) => isFlow(e[3])).length === 379
    )
      break
    await p.waitForTimeout(250)
  }
  const gaps = await p.evaluate(() => {
    cancelAnimationFrame(window.sampler)
    return window.frameGaps
  })
  if (gaps.length) {
    gaps.sort((a, b) => a - b)
    console.log('Waterworks frame intervals during flight (ms)', {
      samples: gaps.length,
      p95: gaps[Math.floor(gaps.length * 0.95)],
      longest: gaps.at(-1),
    })
  }
  const inputs = await p.evaluate(() => window.inputGaps)
  assert.ok(inputs.length >= 6)
  console.log('Flight key to next animation callback (ms)', {
    samples: inputs.length,
    longest: Math.max(...inputs),
  })
  const filled = await quit()
  assert.deepEqual(filled.water, [])
  assert.equal(filled.edits.filter((e) => isFlow(e[3])).length, 379)
  assert.ok(filled.channels.length > 0)
  assert.ok(filled.edits.some((e) => e.join() === [2, 25, 15, FLOW].join()))
  assert.ok(filled.edits.some(([x, y, z, id]) => x === 5 && y === 23 && z === 17 && isFlow(id)))
  // Restore the original camera to aim exactly at the gate in a portable copy.
  const old = JSON.parse(await readFile('docs/playtest/waterworks.mycraft', 'utf8'))
  await p.click('#worlds')
  await p.setInputFiles('#file', {
    name: 'filled.mycraft',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...filled, player: old.player })),
  })
  await p.locator('.world').nth(1).waitFor()
  await play()
  await click('right')
  // Observe the first settled autosave of the newly closed gate.
  let closed
  const until = Date.now() + 16000
  while (!closed && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 250))
    closed = (await data(p)).find(
      (w) =>
        w.name === filled.name + ' (copy)' &&
        !w.water.length &&
        !w.operations.length &&
        w.edits.some((e) => e.join() === [0, 27, 15, BRICK].join()),
    )
  }
  assert.ok(closed, 'gate did not settle and autosave')
  assert.ok(!closed.edits.some((e) => isFlow(e[3])))
  await ctx.close()
  console.log('Waterworks passed mid-flow reload, chunk eviction, portable copy, dam and drainage.')
}

async function testPreferences(browser) {
  for (const mode of ['denied', 'quota', 'invalid']) {
    const ctx = await browser.newContext()
    await ctx.addInitScript((mode) => {
      if (mode === 'denied') {
        Object.defineProperty(window, 'localStorage', {
          get() {
            throw new DOMException('Denied', 'SecurityError')
          },
        })
      } else if (mode === 'quota') {
        Storage.prototype.setItem = () => {
          throw new DOMException('Full', 'QuotaExceededError')
        }
      } else {
        localStorage.setItem('distance', '3.5')
        if (!localStorage.getItem('mycraft.distance'))
          localStorage.setItem('mycraft.distance', '3.5')
        localStorage.setItem('mycraft.sensitivity', 'Infinity')
      }
    }, mode)
    const p = await visit(ctx)
    await p.click('#settings')
    assert.equal(await p.inputValue('#distance'), '5')
    assert.equal(await p.inputValue('#sensitivity'), '5')
    await p.locator('#distance').press('Home')
    if (mode !== 'invalid') await p.getByText(/settings storage unavailable/).waitFor()
    await p.click('#back')
    if (mode === 'invalid') {
      assert.deepEqual(
        await p.evaluate(() => [
          localStorage.getItem('distance'),
          localStorage.getItem('mycraft.distance'),
        ]),
        ['3.5', '3'],
      )
      await p.evaluate(() => localStorage.setItem('mycraft.distance', '100000'))
      await p.reload()
      await p.click('#settings')
      assert.equal(await p.inputValue('#distance'), '5')
    } else {
      await p.click('#settings')
      assert.equal(await p.inputValue('#distance'), '3')
    }
    await p.click('#back')
    await p.waitForSelector('#new')
    await ctx.close()
  }
  console.log('Settings work with blocked reads, failed writes and invalid stored values.')
}
async function denyCapture(ctx) {
  await ctx.addInitScript(() => {
    HTMLCanvasElement.prototype.requestPointerLock = () =>
      Promise.reject(new DOMException('Denied', 'NotAllowedError'))
  })
}
async function testDrag(browser) {
  const ctx = await browser.newContext()
  await denyCapture(ctx)
  const p = await visit(ctx)
  await p.click('#new')
  await p.fill('#seed', 'Lake150')
  await p.click('#start')
  await p.waitForSelector('#look-hint')
  await p.waitForSelector('#toast:empty', { state: 'attached' })
  await p.mouse.move(500, 40)
  await p.mouse.down()
  await p.mouse.move(540, 690, { steps: 12 })
  await p.mouse.up()
  await p.keyboard.press('Escape')
  await p.waitForSelector('#resume')
  await p.click('#resume')
  await p.waitForSelector('#look-hint')
  await p.mouse.click(500, 300) // Engage without breaking the targeted block.
  await p.mouse.click(500, 300)
  await p.keyboard.press('Escape')
  await p.click('#quit')
  await p.waitForSelector('#new')
  const [s] = await data(p)
  assert.ok(s.player.pitch < -1.4 && s.player.yaw < 0)
  assert.deepEqual(s.edits, [[0, 23, 24, 0]])
  await ctx.close()
  console.log('Mouse lock denial: drag turned the camera and only the click removed a block.')
}
async function installLegacy(p, save) {
  await p.evaluate(
    (world) =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open('mycraft-v1', 1)
        req.onupgradeneeded = () =>
          req.result.createObjectStore('worlds', { keyPath: 'id' }).add(world)
        req.onsuccess = () => {
          req.result.close()
          resolve()
        }
        req.onerror = () => reject(req.error)
      }),
    save,
  )
}
async function testMouseButtons(browser, drag) {
  const ctx = await browser.newContext()
  if (drag) await denyCapture(ctx)
  await ctx.addInitScript(() => localStorage.setItem('mycraft.stats', 'true'))
  const p = await visit(ctx)
  const world = JSON.parse(await readFile('docs/playtest/lodge.mycraft', 'utf8'))
  world.player = { x: 0.5, y: 26, z: 24.5, pitch: -1.55, yaw: 0, flying: true }
  world.edits = []
  await installLegacy(p, world)
  await p.click('#worlds')
  await p.click('.world button.primary')
  if (drag) await p.waitForSelector('#look-hint')
  else await aim(p)
  await p.waitForFunction(() => parseInt(document.querySelector('#stats').textContent) > 0)
  if (drag) await p.mouse.move(500, 300)
  await p.mouse.down()
  // Locked left breaks the surface. Dragging must leave that surface intact.
  if (drag) await p.mouse.move(530, 315, { steps: 3 })
  await p.mouse.down({ button: 'right' })
  await p.mouse.up({ button: 'right' })
  await p.keyboard.press('1')
  await p.mouse.down({ button: 'middle' })
  await p.mouse.up()
  await p.mouse.up({ button: 'middle' })
  await p.keyboard.press('Escape')
  await p.click('#quit')
  await p.waitForSelector('#new')
  const [saved] = await data(p)
  const brick = world.bar[world.slot]
  assert.deepEqual(saved.edits, [[0, drag ? 24 : 23, 24, brick]])
  assert.equal(saved.bar[0], brick)
  await ctx.close()
  console.log('Overlapping mouse buttons passed in', drag ? 'drag mode' : 'pointer lock')
}
async function testWaterMigration(browser) {
  const ctx = await browser.newContext()
  const p = await visit(ctx)
  const old = JSON.parse(await readFile('docs/playtest/waterworks.mycraft', 'utf8'))
  old.edits = [
    [-1, 50, 12, 7],
    [0, 50, 12, 7],
  ]
  old.water = [
    [-1, 51, 12],
    [0, 51, 12],
    [504, 21, -42],
  ]
  await p.evaluate(
    (world) =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open('mycraft-v1', 2)
        req.onerror = () => reject(req.error)
        req.onupgradeneeded = () => {
          const db = req.result
          const { edits, ...header } = world
          const worlds = db.createObjectStore('worlds', { keyPath: 'id' })
          worlds.add({ ...header, revision: 12 })
          const chunks = db.createObjectStore('chunks')
          chunks.put([edits[0]], [world.id, '-1,0'])
          chunks.put([edits[1]], [world.id, '0,0'])
        }
        req.onsuccess = () => {
          req.result.close()
          resolve()
        }
      }),
    old,
  )
  await p.click('#worlds')
  await p.waitForSelector('.world')
  const [saved] = await data(p)
  assert.equal(saved.revision, 12)
  assert.deepEqual(saved.edits.sort(), old.edits.sort())
  assert.deepEqual(saved.water.sort(), old.water.sort())
  const [download] = await Promise.all([
    p.waitForEvent('download'),
    p.getByRole('button', { name: 'Export' }).click(),
  ])
  const copy = parseSave(await readFile(await download.path(), 'utf8'))
  assert.deepEqual(copy.water.sort(), old.water)
  await p.click('.world button.primary')
  await p.waitForSelector('#hotbar')
  await p.waitForSelector('#toast:empty', { state: 'attached' })
  await p.keyboard.press('Escape')
  await p.click('#quit')
  await p.waitForSelector('#new')
  const [after] = await data(p)
  assert.ok(after.revision > 12)
  assert.deepEqual(after.water, [[504, 21, -42]])
  assert.deepEqual(after.edits.sort(), old.edits)
  await ctx.close()
  console.log(
    'Version 2 migration kept the revision, edits and paused water through export and play.',
  )
}
async function testLegacyBackup(browser) {
  const ctx = await browser.newContext()
  const p = await visit(ctx)
  const old = JSON.parse(await readFile('docs/playtest/lodge.mycraft', 'utf8'))
  old.seed = 'Lake\n150'
  old.player.y = 75
  await installLegacy(p, old)
  await p.click('#worlds')
  await p.getByRole('button', { name: 'Seed link' }).click()
  await p.getByText(/cannot be shared by link/).waitFor()
  const [download] = await Promise.all([
    p.waitForEvent('download'),
    p.getByRole('button', { name: 'Export' }).click(),
  ])
  const file = join(dir, 'legacy.mycraft')
  await download.saveAs(file)
  const exported = JSON.parse(await readFile(file, 'utf8'))
  assert.equal(exported.seed, old.seed)
  await p.setInputFiles('#file', file)
  await p.getByText(/Imported as a separate copy|Cannot import/).waitFor()
  assert.match(await p.locator('#toast').innerText(), /Imported as a separate copy/)
  const worlds = await data(p)
  assert.equal(worlds.length, 2)
  const copy = worlds.find((w) => w.id !== old.id)
  assert.equal(copy.seed, old.seed)
  assert.deepEqual(copy.player, old.player)
  assert.deepEqual(copy.edits.sort(), old.edits.slice().sort())
  await ctx.close()
  console.log(
    'Migrated multiline seed survives file export and import while link sharing stays blocked.',
  )
}
async function testDelayedSave(browser) {
  const ctx = await browser.newContext()
  await ctx.addInitScript(() => localStorage.setItem('mycraft.stats', 'true'))
  const p = await visit(ctx)
  const initial = JSON.parse(await readFile('docs/playtest/lodge.mycraft', 'utf8'))
  initial.player = { x: 0.5, y: 24, z: 24.5, pitch: -1.55, yaw: 0, flying: false }
  initial.edits = []
  await installLegacy(p, initial)
  await p.click('#worlds')
  await p.click('.world button.primary')
  await aim(p)
  await p.waitForFunction(() => parseInt(document.querySelector('#stats').textContent) > 0)
  // Keep a competing writer open until the player has fallen. Queue a read
  // directly behind the pause save so another autosave cannot mask the bug.
  await p.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open('mycraft-v1')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const store = db.transaction('worlds', 'readwrite').objectStore('worlds')
          const keepBusy = () => {
            store.count().onsuccess = () => {
              if (!window.releaseWriter) keepBusy()
            }
          }
          keepBusy()
          window.queueRead = () =>
            new Promise((done, fail) => {
              const tx = db.transaction(['worlds', 'chunks', 'water', 'channels'])
              const headers = tx.objectStore('worlds').getAll()
              const chunks = tx.objectStore('chunks').getAll()
              const water = tx.objectStore('water').getAll()
              const channels = tx.objectStore('channels').getAll()
              tx.onabort = () => fail(tx.error)
              tx.oncomplete = () => {
                db.close()
                done({
                  ...headers.result[0],
                  edits: chunks.result.flat(),
                  water: water.result.flat(),
                  channels: channels.result.flat(),
                })
              }
            })
          resolve()
        }
      }),
  )
  await p.keyboard.press('Escape')
  await p.waitForSelector('#resume')
  await p.evaluate(() => {
    window.firstSave = window.queueRead()
  })
  await p.click('#resume')
  await aim(p)
  await p.mouse.down({ button: 'middle' })
  await p.mouse.up({ button: 'middle' })
  await p.mouse.down()
  await p.mouse.up()
  await p.waitForFunction(() =>
    /XYZ 0\s+23\s+24/.test(document.querySelector('#stats').textContent),
  )
  const first = await p.evaluate(() => {
    window.releaseWriter = true
    return window.firstSave
  })
  assert.ok(first.revision >= 2)
  assert.equal(first.player.y, 24)
  assert.deepEqual(first.bar, initial.bar)
  assert.deepEqual(first.edits, [])
  assert.deepEqual(first.water, [])
  parseSave(JSON.stringify(first))
  await p.keyboard.press('Escape')
  await p.waitForSelector('#resume')
  const [last] = await data(p)
  assert.equal(last.revision, first.revision + 1)
  assert.equal(Math.floor(last.player.y), 23)
  assert.equal(last.bar[initial.slot], 1)
  assert.deepEqual(last.edits, [[0, 23, 24, 0]])
  parseSave(JSON.stringify(last))
  await ctx.close()
  console.log('Delayed save and following save both restore with matching player, bar and terrain.')
}
async function testConflict(browser) {
  const ctx = await browser.newContext()
  const a = await visit(ctx)
  // Exercise the pre-upgrade layout, including a saved edit across a boundary.
  const old = JSON.parse(await readFile('docs/playtest/lodge.mycraft', 'utf8'))
  old.player = { ...old.player, x: 0.5, y: 24, z: 24.5, pitch: -1.55, yaw: 0, flying: false }
  await installLegacy(a, old)
  await a.click('#worlds')
  await a.waitForSelector('.world')
  assert.deepEqual((await data(a))[0].edits.sort(), old.edits.slice().sort())
  await a.click('.world button.primary')
  await a.waitForSelector('#hotbar')
  await a.keyboard.press('Escape')
  await a.waitForSelector('#quit')
  const b = await ctx.newPage()
  b.setDefaultTimeout(6000)
  await b.goto(base)
  await b.click('#worlds')
  await b.click('.world button.primary')
  await aim(b)
  await b.waitForSelector('#toast:empty', { state: 'attached' })
  await b.mouse.click(600, 350)
  await b.keyboard.press('Escape')
  await b.click('#quit')
  await b.waitForSelector('#new')
  const latest = (await data(b))[0]
  assert.ok(latest.edits.some((e) => e.join(',') === '0,23,24,0'))
  await a.bringToFront()
  await a.click('#quit')
  await a.waitForSelector('#copy')
  await a.click('#copy')
  await a.waitForSelector('#new')
  const copies = await data(a)
  assert.equal(copies.length, 2)
  assert.deepEqual(
    copies.find((s) => s.id === old.id),
    latest,
  )
  assert.deepEqual(copies.find((s) => s.id !== old.id).edits.sort(), old.edits.slice().sort())
  await ctx.close()
  console.log('Migration and two-tab conflict passed. Both builds survived.')
}
async function testPreviewCopy(browser) {
  const ctx = await browser.newContext()
  const p = await visit(ctx)
  const old = JSON.parse(await readFile('docs/playtest/lodge.mycraft', 'utf8'))
  old.edits = [
    [1, 52, 8, 5],
    [1, 51, 8, 239],
    [1, 50, 8, 3],
  ]
  await installLegacy(p, old)
  await p.click('#worlds')
  await p.click('.world button.primary')
  await p.waitForSelector('#hotbar')
  await p.keyboard.press('Escape')
  await p.click('#quit')
  await p.waitForSelector('#new')
  const copies = await data(p)
  assert.equal(copies.length, 2)
  assert.deepEqual(copies.find((s) => s.id === old.id).edits, old.edits)
  const copy = copies.find((s) => s.id !== old.id)
  assert.equal(copy.version, 2)
  assert.ok(copy.channels.length)
  parseSave(JSON.stringify(copy))
  await ctx.close()
  console.log('Preview migration preserved the original and created a playable v2 copy.')
}
async function run() {
  let context
  try {
    const browser = await chromium.launch(options)
    const file = join(dir, 'house.mycraft')
    try {
      await testWaterMigration(browser)
      await testWater(browser)
      await testDelayedSave(browser)
      await testConflict(browser)
      await testPreviewCopy(browser)
      if (waterOnly) {
        assert.deepEqual(errors, [])
        return
      }
      await testMouseButtons(browser, true)
      await testMouseButtons(browser, false)
      await testLegacyBackup(browser)
      await testDrag(browser)
      await testTrackpad(browser, base)
      await testPreferences(browser)
      const p = await visit(await browser.newContext())
      await p.click('#new')
      await p.fill('#name', 'Test build')
      await p.fill('#seed', 'Lake150')
      await p.click('#start')
      await aim(p)
      await p.keyboard.press('e')
      await p.keyboard.press('4')
      await p.getByTitle('Daisy', { exact: true }).click()
      assert.equal(await p.locator('#label').innerText(), 'Daisy')
      await p.keyboard.press('Escape')
      const [download] = await Promise.all([p.waitForEvent('download'), p.click('#export')])
      await download.saveAs(file)
    } finally {
      await browser.close()
    }
    const exported = JSON.parse(await readFile(file, 'utf8'))
    assert.equal(exported.seed, 'Lake150')
    assert.equal(exported.bar[3], 19)
    // The playtest house spans the chunk boundary at x = 0.
    const source = JSON.parse(await readFile('docs/playtest/lodge.mycraft', 'utf8'))
    context = await start()
    let p = await visit(context)
    await p.click('#worlds')
    const upload = async (obj) =>
      p.setInputFiles('#file', {
        name: 'test.mycraft',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(obj)),
      })
    await upload({ ...source, version: 99 })
    await p.getByText(/Cannot import/).waitFor()
    await upload({ ...source, player: { ...source.player, x: 999999 } })
    await p.getByText(/inside a block or outside/).waitFor()
    assert.equal((await data(p)).length, 0)
    for (let i = 1; i <= 2; i++) {
      await upload(source)
      await p
        .locator('.world')
        .nth(i - 1)
        .waitFor()
    }
    await context.close()
    context = await start()
    p = await visit(context)
    await p.click('#worlds')
    await p.waitForSelector('.world')
    const saves = await data(p)
    assert.equal(new Set(saves.map((s) => s.id)).size, 2)
    for (const s of saves) assert.deepEqual(s.edits.sort(), source.edits.slice().sort())
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await p.locator('.world button:last-child').first().click()
    await p.getByText(/Seed link copied/).waitFor()
    const link = await p.evaluate(() => navigator.clipboard.readText())
    assert.equal(link, base + '?seed=Lake150')
    await p.goto(link)
    await p.click('#start')
    await p.keyboard.press('Escape')
    await p.click('#quit')
    await p.waitForSelector('#new')
    const pristine = (await data(p)).find((s) => s.name === 'My World')
    assert.equal(pristine.seed, source.seed)
    assert.deepEqual(pristine.edits, [])
    const spaced = ' Lake150 + & 🌲 '
    await p.click('#worlds')
    await upload({ ...source, seed: spaced, player: { ...source.player, y: 75 } })
    await p.locator('.world').nth(3).waitFor()
    await p.locator('.world button:last-child').first().click()
    await p.getByText(/Seed link copied/).waitFor()
    const spacedLink = await p.evaluate(() => navigator.clipboard.readText())
    assert.equal(new URL(spacedLink).searchParams.get('seed'), spaced)
    await p.goto(spacedLink)
    await p.fill('#name', 'Round trip')
    await p.click('#start')
    await p.keyboard.press('Escape')
    await p.click('#quit')
    await p.waitForSelector('#new')
    assert.equal((await data(p)).find((s) => s.name === 'Round trip').seed, spaced)
    assert.deepEqual(errors, [])
    console.log(
      'Browser checks passed: inventory, export, invalid file, duplicate import, restart, seed link.',
    )
  } finally {
    await context?.close()
    await rm(dir, { recursive: true, force: true })
  }
}
await run()
