// Run against the production preview. The profile is temporary and independent
// of the developer's browser, including across the restart below.
import { chromium } from 'playwright'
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
const visit = async (ctx) => {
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
          const req = open.result.transaction('worlds').objectStore('worlds').getAll()
          req.onsuccess = () => resolve(req.result)
          req.onerror = () => reject(req.error)
        }
      }),
  )
let context
try {
  const browser = await chromium.launch(options)
  const file = join(dir, 'house.mycraft')
  try {
    const p = await visit(await browser.newContext())
    await p.click('#new')
    await p.fill('#name', 'Test build')
    await p.fill('#seed', 'Lake150')
    await p.click('#start')
    await p.waitForFunction(() => !!document.pointerLockElement)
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
  for (const s of saves) assert.deepEqual(s.edits, source.edits)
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
  assert.deepEqual(errors, [])
  console.log(
    'Browser checks passed: inventory, export, invalid file, duplicate import, restart, seed link.',
  )
} finally {
  await context?.close()
  await rm(dir, { recursive: true, force: true })
}
