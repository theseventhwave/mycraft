import assert from 'node:assert/strict'
import { devices, webkit } from 'playwright'

export async function testTrackpad(browser, base) {
  const ctx = await browser.newContext({ ...devices['iPad Pro 11 landscape'] })
  try {
    await ctx.addInitScript(() => {
      Object.defineProperty(HTMLCanvasElement.prototype, 'requestPointerLock', { value: undefined })
    })
    const p = await ctx.newPage()
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    p.setDefaultTimeout(15000)
    await p.goto(base + '?seed=Lake150')
    await p.click('#start')
    const hint = p.locator('#look-hint')
    await hint.waitFor()
    await p.waitForSelector('#toast:empty', { state: 'attached' })
    await p.mouse.move(250, 150)
    await p.mouse.click(400, 300)
    assert.match(await hint.innerText(), /Move to look/)
    await p.mouse.move(520, 380, { steps: 6 })
    await p.keyboard.press('p')
    await p.waitForSelector('#resume')
    await p.mouse.move(150, 210)
    await p.click('#resume')
    assert.match(await hint.innerText(), /Click to look/)
    await p.mouse.move(780, 240)
    // An equal distance out and back cancels direct motion. Only the
    // additional movement while at the edge should change the final yaw.
    await p.mouse.click(400, 300)
    const right = await p.evaluate(() => innerWidth - 2)
    await p.mouse.move(right, 300)
    await p.evaluate(async () => {
      for (let i = 0; i < 6; i++) await new Promise(requestAnimationFrame)
    })
    await p.mouse.move(400, 300)
    await p.dispatchEvent('canvas', 'pointercancel', { pointerType: 'mouse' })
    assert.match(await hint.innerText(), /Click to look/)
    await p.mouse.move(100, 350)
    await p.keyboard.press('p')
    await p.click('#quit')
    await p.waitForSelector('#new')
    const world = await p.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const req = indexedDB.open('mycraft-v1')
          req.onerror = () => reject(req.error)
          req.onsuccess = () => {
            const db = req.result
            const read = db.transaction('worlds').objectStore('worlds').getAll()
            read.onsuccess = () => resolve(read.result[0])
            read.onerror = () => reject(read.error)
            db.close()
          }
        }),
    )
    assert.ok(world.player.yaw < -0.61 && world.player.yaw > -1.9, JSON.stringify(world.player))
    assert.ok(Math.abs(world.player.pitch + 0.61) < 0.001, JSON.stringify(world.player))
    assert.deepEqual(errors, [])
    console.log('Click-to-look passed with no buttons held. Pausing released the camera.')
  } finally {
    await ctx.close()
  }
}

if (import.meta.main) {
  const browser = await webkit.launch({ headless: true })
  try {
    await testTrackpad(browser, 'http://127.0.0.1:4173/mycraft/')
  } finally {
    await browser.close()
  }
}
