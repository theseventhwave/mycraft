// Two loopback origins exercise real browser preflights and POST replies.
// Both GitHub transports use fixtures. No real token or pointer lock.
import { chromium, webkit } from 'playwright'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createServer as vite } from 'vite'
import assert from 'node:assert/strict'
import { handle } from '../feedback/api/feedback.ts'

const inbox = { owner: 'fixture', name: 'private', id: 42, ownerId: 9 }
const writes = [],
  methods = [],
  errors = []
let activeCode = 'sprout'
let origin,
  endpoint,
  hold,
  refuse = false
const useWebKit = process.argv.includes('--webkit')
const server = createServer(async (req, res) => {
  methods.push(req.method)
  const request = new Request(endpoint, {
    method: req.method,
    headers: req.headers,
    body: req.method === 'POST' ? req : undefined,
    duplex: 'half',
  })
  const response = await handle(
    request,
    { inbox, origin, enabled: true, code: activeCode, token: 'fixture', signingKey: 'test-key' },
    async (r) => {
      if (refuse) return new Response(null, { status: 503 })
      if (r.method === 'GET')
        return Response.json({
          id: 42,
          owner: { id: 9 },
          full_name: 'fixture/private',
          private: true,
          visibility: 'private',
          archived: false,
          has_issues: true,
        })
      writes.push(await r.json())
      return Response.json({ number: writes.length }, { status: 201 })
    },
  )
  if (response.status === 201 && hold) {
    server.emit('accepted')
    await hold.promise
  }
  res.writeHead(response.status, Object.fromEntries(response.headers))
  res.end(await response.text())
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
endpoint = 'http://127.0.0.1:' + server.address().port + '/api/feedback'
const game = await vite({
  logLevel: 'error',
  server: { host: '127.0.0.1', port: 0, ws: false, hmr: false },
  define: { 'import.meta.env.VITE_FEEDBACK_URL': JSON.stringify(endpoint) },
})
let browser
try {
  await game.listen()
  origin = 'http://127.0.0.1:' + game.httpServer.address().port
  browser = useWebKit
    ? await webkit.launch({ headless: true })
    : await chromium.launch({
        ignoreDefaultArgs: ['--disable-back-forward-cache'],
        headless: true,
        channel: process.env.CHROME_CHANNEL,
        executablePath: process.env.CHROME_BIN,
      })
  const context = await browser.newContext({
    viewport: { width: 1024, height: 768 },
    hasTouch: true,
  })
  const p = await context.newPage()
  p.setDefaultTimeout(8000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.addInitScript(() => {
    HTMLCanvasElement.prototype.requestPointerLock = undefined
    try {
      localStorage.setItem('mycraft.distance', '3')
    } catch {
      /* Storage denied. */
    }
    window.addEventListener('pageshow', (e) => {
      window.fromHistory = e.persisted
    })
  })
  const issue = {
    user: { id: 108553205 },
    labels: [{ name: 'player-visible' }, { name: 'released' }],
    body: 'Hidden notes<!-- player-card -->Ice | Ice <b>slides</b>!<!-- player-card -->',
    state: 'closed',
    closed_at: '2026-01-02T00:00:00Z',
  }
  // Intercept only GitHub in the page. Browser routing can bypass CORS preflights.
  await p.addInitScript((issue) => {
    const realFetch = window.fetch
    window.reads = 0
    window.receipts = 0
    window.fetch = async (r, init) => {
      if (
        r instanceof Request &&
        r.method === 'POST' &&
        new URL(r.url).pathname === '/api/feedback'
      ) {
        const response = await realFetch(r, init)
        if (response.status === 200) return response
        // Count after the game reads the actual receipt. Wait a task for
        // the send handler to finish before asserting the newer UI state.
        const read = response.json.bind(response)
        response.json = async () => {
          const result = await read()
          setTimeout(() => window.receipts++, 0)
          return result
        }
        return response
      }
      if (!(r instanceof Request) || new URL(r.url).hostname !== 'api.github.com')
        return realFetch(r, init)
      if (window.offline) throw Error('offline')
      window.reads++
      if (r.headers.has('authorization')) throw Error('unexpected credentials')
      return Response.json([
        ...Array(11).fill(issue),
        { ...issue, user: { id: 5 }, body: issue.body.replace('Ice', 'UNTRUSTED') },
        {
          ...issue,
          state: 'open',
          labels: [{ name: 'player-visible' }, { name: 'building' }],
          body: issue.body.replace('Ice', 'Snow'),
        },
      ])
    }
  }, issue)
  const click = (id) => p.click('#' + id)
  const stored = () => p.evaluate(() => sessionStorage.getItem('mycraft.feedback.v1'))
  const shot = async (name) => {
    if (process.env.FEEDBACK_SHOTS)
      await p.screenshot({ path: process.env.FEEDBACK_SHOTS + '/' + name + '.png' })
  }
  await p.goto(origin + '/mycraft/?seed=Join')
  await p.waitForSelector('#enter')
  await shot('club')
  await p.keyboard.press('Escape')
  assert.equal(await p.locator('#new, #feedback, #start, #worlds, canvas').count(), 0)
  await p.fill('#club', 'wrong')
  await click('enter')
  await p.getByText(/That code/).waitFor()
  assert.equal(await p.locator('#start').count(), 0)
  assert.equal(writes.length, 0)
  assert.ok(methods.includes('OPTIONS'))
  await p.fill('#club', 'sprout')
  await p.press('#club', 'Enter')
  await p.waitForSelector('#seed')
  assert.equal(await p.inputValue('#seed'), 'Join')
  assert.doesNotMatch(
    await p.evaluate(() => JSON.stringify([localStorage, sessionStorage, location.href])),
    /sprout/,
  )
  assert.equal(writes.length, 0)
  const remembered = await p.evaluate(() => localStorage.getItem('mycraft.club.v1'))
  assert.match(remembered, /^[a-f0-9]{64}$/)
  const another = await p.context().newPage()
  await another.goto(origin + '/mycraft/')
  await another.waitForSelector('#new', { timeout: 8000 })
  assert.equal(await another.locator('#club').count(), 0)
  await another.close()
  const fresh = await browser.newPage()
  await fresh.goto(origin + '/mycraft/')
  await fresh.waitForSelector('#club', { timeout: 8000 })
  assert.equal(await fresh.locator('#new, #worlds').count(), 0)
  await fresh.close()
  // A forged local value is insufficient, and a temporary outage keeps
  // the remembered pass for a later attempt without starting the game.
  await p.evaluate(() => localStorage.setItem('mycraft.club.v1', '0'.repeat(64)))
  await p.reload()
  await p.getByText('Please enter the current club code.').waitFor()
  await p.evaluate((pass) => localStorage.setItem('mycraft.club.v1', pass), remembered)
  await p.context().setOffline(true)
  await p.fill('#club', 'sprout')
  await click('enter')
  await p.getByText(/Couldn’t check the code/).waitFor()
  assert.equal(await p.locator('#start').count(), 0)
  assert.equal(await p.evaluate(() => localStorage.getItem('mycraft.club.v1')), remembered)
  await p.context().setOffline(false)
  await p.goto(origin + '/mycraft/')
  await p.waitForSelector('#feedback')
  await p.evaluate(() => document.fonts.ready)
  await shot('home')
  await p.tap('#feedback')
  await p.waitForSelector('#cards article')
  assert.equal(await p.locator('article').count(), 12)
  assert.match(await p.textContent('#cards'), /<b>slides<\/b>/)
  assert.doesNotMatch(await p.textContent('#cards'), /Hidden|UNTRUSTED/)
  await shot('ideas')
  async function tabAndScroll(selector) {
    await p.keyboard.press('Tab')
    assert.ok(
      await p
        .locator(selector)
        .evaluate(
          (el) => el === document.activeElement && getComputedStyle(el).outlineStyle !== 'none',
        ),
    )
    await p.keyboard.press('PageDown')
    await p.waitForFunction((selector) => document.querySelector(selector).scrollTop > 0, selector)
  }
  await p.focus('#news')
  await tabAndScroll('#cards')
  await click('news')
  await p.waitForSelector('#cards article')
  assert.equal(await p.locator('article').count(), 5)
  assert.equal(await p.evaluate(() => window.reads), 1)
  await click('write')
  await p.selectOption('#category', 'bug')
  await p.fill('#description', 'A line\n'.repeat(35))
  await p.fill('#expected', 'Expected')
  await click('check')
  await tabAndScroll('.preview')
  await click('back')
  await p.fill('#expected', '')
  await p.fill('#description', 'P E 123')
  assert.ok(await p.isDisabled('#check'))
  await p.fill('#expected', 'Stay on the bridge.')
  await shot('bug')
  await click('check')
  assert.equal(await p.locator('#club').count(), 0)
  await click('send')
  await p.getByText('Sent for review', { exact: true }).waitFor()
  assert.deepEqual(writes, [
    { title: 'Playtest · bug', body: '    P E 123\n    \n    Expected\n    Stay on the bridge.' },
  ])
  assert.equal(await stored(), null)
  await click('back')
  await click('write')
  await p.fill('#description', 'More flowers')
  await click('check')
  hold = Promise.withResolvers()
  const accepted = once(server, 'accepted', { signal: AbortSignal.timeout(8000) })
  await click('send')
  await p.waitForSelector('#send:disabled')
  await accepted
  assert.equal(writes.length, 2)
  assert.doesNotMatch(await stored(), /sprout/)
  await p.reload()
  hold.resolve()
  hold = undefined
  await click('feedback')
  await click('write')
  assert.equal(await p.inputValue('#description'), 'More flowers')
  await click('check')
  assert.equal(await p.locator('#club').count(), 0)
  assert.match(await p.textContent('#warning'), /copy/)
  assert.equal(await p.textContent('#send'), 'Send again')
  await click('back')
  await p.fill('#description', 'More flowers!')
  await p.keyboard.press('Backspace')
  await click('check')
  assert.match(await p.textContent('#warning'), /copy/)
  refuse = true
  await click('send')
  await p.waitForSelector('#send:enabled')
  refuse = false
  const notice = await p.textContent('#warning')
  assert.match(notice, /This try failed.*earlier message.*copy/)
  assert.equal(await p.textContent('#reply'), '')
  await click('back')
  await click('back')
  assert.equal(await p.textContent('#notice'), notice)
  await click('write')
  await click('discard')
  assert.equal(await stored(), null)
  await p.reload()
  await click('feedback')
  await click('write')
  assert.equal(await p.inputValue('#description'), '')
  assert.equal(writes.length, 2)
  {
    await p.fill('#description', 'A discarded message')
    await click('check')
    await p.goto(origin + '/mycraft/?seed=Return')
    await click('back')
    await click('feedback')
    await click('write')
    await click('discard')
    await click('write')
    await p.fill('#description', 'A different draft')
    const newer = await stored()
    await p.goBack({ waitUntil: 'commit' })
    await p.waitForFunction(() => !location.search && window.fromHistory !== undefined)
    const cached = await p.evaluate(() => window.fromHistory)
    // Require a real cache hit on installed Chrome. The headless shell can
    // do a full navigation instead, which should also keep the new draft.
    if (!useWebKit && process.env.CHROME_CHANNEL === 'chrome') assert.ok(cached)
    if (!cached) await click('feedback')
    assert.equal(await p.locator('#club, #send').count(), 0)
    assert.doesNotMatch(await p.innerText('#screen'), /discarded message/)
    assert.equal(await stored(), newer)
    await click('write')
    assert.equal(await p.inputValue('#description'), 'A different draft')
    await click('check')
    assert.equal(await p.locator('#club').count(), 0)
    assert.ok(await p.isEnabled('#send'))
    await click('back')
    console.log('Back kept only the new draft. Restored from cache:', cached)
  }
  // Two sends with identical text, separated by Discard in another history
  // entry. An old 201 must not settle the current send or erase its draft.
  {
    const count = writes.length
    async function startSend() {
      await click('check')
      hold = Promise.withResolvers()
      const accepted = once(server, 'accepted', { signal: AbortSignal.timeout(8000) })
      await click('send')
      await accepted
      return hold
    }
    await p.fill('#description', 'Same text, different draft')
    const old = await startSend()
    try {
      const previous = await stored()
      await p.goto(origin + '/mycraft/?seed=Overlap')
      await click('back')
      await click('feedback')
      await click('write')
      await click('discard')
      await click('write')
      await p.fill('#description', 'Same text, different draft')
      await p.goBack({ waitUntil: 'commit' })
      await p.waitForFunction(() => !location.search && window.fromHistory !== undefined)
      const cached = await p.evaluate(() => window.fromHistory)
      if (!useWebKit && process.env.CHROME_CHANNEL === 'chrome') assert.ok(cached)
      if (!cached) await click('feedback')
      await click('write')
      const current = await startSend()
      const revision = await stored()
      assert.ok(revision)
      assert.notEqual(revision, previous)
      assert.equal(writes.length, count + 2)
      assert.deepEqual(writes[count], writes[count + 1])
      old.resolve()
      if (cached) await p.waitForFunction(() => window.receipts === 1)
      assert.equal(await stored(), revision)
      assert.equal(await p.innerText('#send'), 'Sending…')
      assert.ok(await p.isDisabled('#send'))
      current.resolve()
      await p.getByText('Sent for review', { exact: true }).waitFor()
      assert.equal(await stored(), null)
      await click('back')
      await click('write')
      console.log('An old 201 did not settle the new send. Restored from cache:', cached)
    } finally {
      old.resolve()
      hold?.resolve()
      hold = undefined
    }
  }
  await p.fill('#description', 'Test a late reply')
  await click('check')
  hold = Promise.withResolvers()
  const late = once(server, 'accepted', { signal: AbortSignal.timeout(8000) })
  await click('send')
  await late
  await p.keyboard.press('Escape')
  assert.ok(await p.isDisabled('#write'))
  await p.keyboard.press('Escape')
  await click('new')
  await click('start')
  await p.waitForSelector('#look-hint')
  hold.resolve()
  hold = undefined
  await p.waitForFunction(() => !sessionStorage.getItem('mycraft.feedback.v1'))
  assert.ok(await p.isVisible('#look-hint'))
  await p.keyboard.press('p')
  await click('feedback')
  await click('write')
  await p.selectOption('#category', 'change')
  await p.focus('#description')
  await p.keyboard.type('pe123')
  assert.equal(await p.inputValue('#description'), 'pe123')
  await p.setViewportSize({ width: 390, height: 430 })
  assert.ok(await p.locator('.feedback').evaluate((e) => e.scrollWidth <= e.clientWidth))
  await p.tap('#discard')
  await click('back')
  await click('quit')
  await p.waitForSelector('#new')
  await click('worlds')
  await p.waitForSelector('.world')
  assert.equal(await p.evaluate(() => !!document.pointerLockElement), false)
  activeCode = 'new-code'
  await p.reload()
  await p.getByText('Please enter the current club code.').waitFor()
  assert.equal(await p.locator('#new, #start, #worlds, #feedback').count(), 0)
  await p.fill('#club', 'new-code')
  await click('enter')
  await click('worlds')
  await p.waitForSelector('.world')
  activeCode = 'sprout'
  await p.addInitScript(() => {
    for (const key of ['sessionStorage', 'localStorage'])
      Object.defineProperty(window, key, {
        get() {
          throw new Error('denied')
        },
      })
    window.offline = true
  })
  await p.reload()
  await p.fill('#club', 'sprout')
  await click('enter')
  await click('feedback')
  await p.getByText('Ideas are unavailable right now.').waitFor()
  await click('write')
  await p.fill('#description', 'Memory only')
  assert.match(await p.innerText('#storage'), /storage/)
  await click('back')
  await click('write')
  assert.equal(await p.inputValue('#description'), 'Memory only')
  await click('discard')
  assert.deepEqual(errors, [])
  console.log(
    'Feedback passed: curated board, CORS refusal and receipt, interrupted send, discard, pause and save.',
  )
} finally {
  hold?.resolve()
  await browser?.close()
  await game.close()
  server.closeAllConnections()
  server.close()
}
