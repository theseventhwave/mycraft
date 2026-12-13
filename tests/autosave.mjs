// Optional large-world check against the same preview as tests/browser.mjs.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL })
try {
  const p = await browser.newPage()
  await p.addInitScript(() => {
    HTMLCanvasElement.prototype.requestPointerLock = undefined
    window.writes = []
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (value, ...args) {
      const before = performance.now()
      const result = put.call(this, value, ...args)
      window.writes.push({
        store: this.name,
        ms: performance.now() - before,
        count: value.edits?.length ?? value.length ?? 0,
        pending: value.water?.length ?? 0,
        key: args[0]?.[1],
      })
      return result
    }
  })
  await p.goto('http://127.0.0.1:4173/mycraft/')
  await p.click('#worlds')
  const s = JSON.parse(await readFile('docs/playtest/lodge.mycraft', 'utf8'))
  s.edits = Array.from({ length: 250000 }, (_, i) => [
    100 + (i % 500),
    24,
    100 + Math.floor(i / 500),
    7,
  ])
  s.water = Array.from({ length: 250000 }, (_, i) => [
    500 + (i % 500),
    24,
    500 + Math.floor(i / 500),
  ])
  s.player = { ...s.player, x: 0.5, y: 24, z: 24.5, pitch: -1.55, yaw: 0, flying: false }
  await p.setInputFiles('#file', {
    name: 'large.mycraft',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(s)),
  })
  await p.waitForSelector('.world')
  await p.evaluate(() => {
    window.writes = []
  })
  await p.click('.world button.primary')
  await p.waitForFunction(() => window.writes.filter((w) => w.store === 'worlds').length >= 3)
  const idle = await p.evaluate(() => window.writes)
  console.log(
    '250,000 edits and 250,000 paused water updates, stationary player. IndexedDB put calls',
    idle,
  )
  assert.ok(idle.every((w) => w.store === 'worlds' && !w.count && !w.pending))
  await p.mouse.click(600, 350) // Activate click-to-look without pointer lock.
  await p.mouse.click(600, 350)
  await p.keyboard.press('Escape')
  await p.click('#quit')
  await p.waitForSelector('#new')
  const chunks = await p.evaluate(() => window.writes.filter((w) => w.store === 'chunks'))
  assert.equal(chunks.length, 1)
  assert.equal(chunks[0].count, 1)
  const writes = await p.evaluate(() => window.writes.filter((w) => w.store === 'water'))
  assert.ok(writes.every((w) => ['-1,1', '0,1'].includes(w.key)))
  await p.click('#worlds')
  const [download] = await Promise.all([
    p.waitForEvent('download'),
    p.getByRole('button', { name: 'Export' }).click(),
  ])
  const exported = JSON.parse(await readFile(await download.path(), 'utf8'))
  assert.equal(exported.water.filter(([x]) => x >= 500).length, 250000)
  console.log('One block removed, one chunk written. All distant water preserved.', chunks)
} finally {
  await browser.close()
}
