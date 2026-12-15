// All requests go to synthetic transports. No network or live credentials.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Composer, postFeedback } from '../src/feedback/composer.ts'
import { handle, submit } from '../feedback/api/feedback.ts'
import { board, BoardReader } from '../src/feedback/board.ts'

const origin = 'https://game.example',
  code = 'fixture-only',
  token = 'fake-token'
const repo = { owner: 'example', ownerId: 101, name: 'inbox', id: 13 }
const cfg = { code, origin, enabled: true, inbox: repo, token }
const secret = 'SYNTHETIC_UNREVIEWED_TEXT'
const idea = { category: 'idea', description: secret, code }
const req = { origin, body: JSON.stringify(idea) }
const target = 'https://api.github.com/repos/example/inbox'
const metadata = {
  id: 13,
  owner: { id: 101 },
  full_name: 'example/inbox',
  private: true,
  visibility: 'private',
  archived: false,
  has_issues: true,
}
const info = () => Response.json(metadata)
const receipt = () => Response.json({ number: 14 }, { status: 201 })
const marker = '<!-- player-card -->'
const line = 'Blue flowers | Grow blue flowers in your garden.'
const card = {
  title: 'Blue flowers',
  summary: 'Grow blue flowers in your garden.',
  status: 'planned',
}
function issue(text = line, status = 'planned') {
  return {
    number: 17,
    user: { id: 108553205, login: 'exclude-author' },
    labels: [{ name: 'player-visible' }, { name: status }],
    state: 'open',
    closed_at: null,
    title: 'exclude-title',
    body: 'exclude-notes' + marker + '\n' + text + '\n' + marker + 'exclude-discussion',
    comments_url: 'exclude-comments',
  }
}
const item = issue()
const view = { kind: 'board', cards: [card], news: [], more: false }
const empty = { ...view, cards: [] }

test('submission creates one private issue and a separate public read only displays curated text', async () => {
  const requests: Request[] = []
  const result = await submit(req, cfg, async (r) => {
    requests.push(r)
    return r.method === 'GET' ? info() : receipt()
  })
  assert.equal(result, 'sent')
  assert.deepEqual(
    requests.map((r) => [r.method, r.url, r.redirect]),
    [
      ['GET', target, 'error'],
      ['POST', target + '/issues', 'error'],
    ],
  )
  for (const r of requests) assert.equal(r.headers.get('authorization'), 'Bearer ' + token)
  assert.equal(requests[0].body, null)
  assert.deepEqual(await requests[1].json(), { title: 'Playtest · idea', body: '    ' + secret })
  const output = await new BoardReader().open(async () => Response.json([item]))
  assert.deepEqual(output, view)
  for (const value of [secret, code, token, 'exclude-'])
    assert.ok(!JSON.stringify(output).includes(value))
})

test('a bug report needs an expectation and keeps all player text indented', async () => {
  const body = JSON.stringify({
    code,
    category: 'bug',
    description: 'I fell.\n\n#42',
    expected: 'Stay on the bridge.',
  })
  let payload
  assert.equal(
    await submit({ ...req, body }, cfg, async (r) => {
      if (r.method === 'GET') return info()
      payload = await r.json()
      return receipt()
    }),
    'sent',
  )
  assert.deepEqual(payload, {
    title: 'Playtest · bug',
    body: '    I fell.\n    \n    #42\n    \n    Expected\n    Stay on the bridge.',
  })
})

test('bad input and missing settings make no GitHub requests', async () => {
  let calls = 0
  const send = async () => {
    calls++
    return receipt()
  }
  for (const patch of [
    { code: 'wrong' },
    { category: 'unexpected' },
    { category: 'bug' },
    { description: '  ' },
    { description: '🌻'.repeat(401) },
    { description: 'a\u0000b' },
    { world: {} },
    { avatar: 'fox' },
    { destination: 'public' },
    { expected: 'extra' },
    { description: 'x'.repeat(4100) },
  ]) {
    assert.ok(
      ['locked', 'invalid'].includes(
        await submit({ ...req, body: JSON.stringify({ ...idea, ...patch }) }, cfg, send),
      ),
    )
  }
  for (const body of ['{', ' '.repeat(4096) + req.body])
    assert.equal(await submit({ ...req, body }, cfg, send), 'invalid')
  assert.equal(await submit({ ...req, origin: 'https://other.example' }, cfg, send), 'locked')
  assert.equal(await submit(req, { ...cfg, enabled: false }, send), 'paused')
  for (const patch of [
    { code: '' },
    { token: '' },
    { inbox: { ...repo, ownerId: 0 } },
    { inbox: { ...repo, name: '../other' } },
  ])
    assert.equal(await submit(req, { ...cfg, ...patch }, send), 'unavailable')
  assert.equal(calls, 0)
})

test('private destination must match both immutable IDs, name and permissions before POST', async () => {
  for (const patch of [
    { private: false },
    { visibility: 'public' },
    { full_name: 'example/public' },
    { id: 2 },
    { owner: { id: 9 } },
    { archived: true },
    { has_issues: false },
    { owner: null },
    { private: undefined },
  ]) {
    const calls: string[] = []
    assert.equal(
      await submit(req, cfg, async (r) => {
        calls.push(r.method)
        return Response.json({ ...metadata, ...patch })
      }),
      'unavailable',
    )
    assert.deepEqual(calls, ['GET'])
  }
})

test('a redirect on either leg sends no token or text to a second destination', async () => {
  for (const leg of ['GET', 'POST'])
    for (const status of [301, 302, 307, 308]) {
      for (const location of ['https://elsewhere.example/receive', target + '-renamed/issues']) {
        const requests: string[] = []
        // Simulate fetch policy before handing any response to the caller.
        const result = await submit(req, cfg, async (r) => {
          requests.push(r.url)
          if (r.method !== leg) return info()
          const response = Response.redirect(location, status)
          if (r.redirect === 'error') throw new TypeError('Redirect refused')
          if (r.redirect === 'follow') requests.push(response.headers.get('location')!)
          return response
        })
        assert.equal(result, leg === 'GET' ? 'unavailable' : 'uncertain')
        assert.deepEqual(requests, leg === 'GET' ? [target] : [target, target + '/issues'])
      }
    }
})

test('known refusals keep the draft without a duplicate warning, even with a non-JSON error', async () => {
  for (const status of [401, 403, 404, 410, 422, 429]) {
    const form = new Composer()
    form.edit({ category: 'idea', description: secret, expected: '' })
    let posts = 0
    const result = await form.press(() =>
      submit(req, cfg, async (r) => {
        if (r.method === 'GET') return info()
        posts++
        return new Response(secret, { status })
      }),
    )
    assert.equal(result, status === 429 ? 'slow' : 'unavailable')
    assert.equal(posts, 1)
    assert.equal(form.draft.description, secret)
  }
})

test('lost write receipts, malformed successes and server failures are ambiguous and never resent', async () => {
  for (const response of [
    new Response('broken', { status: 201 }),
    Response.json({ number: 0 }, { status: 201 }),
    Response.json({ number: 1 }),
    new Response(secret, { status: 503 }),
    undefined,
  ]) {
    const form = new Composer()
    form.edit({ category: 'idea', description: secret, expected: '' })
    let calls = 0
    assert.equal(
      await form.press(() =>
        submit(req, cfg, async (r) => {
          calls++
          if (r.method === 'GET') return info()
          if (!response) throw Error(secret)
          return response
        }),
      ),
      'uncertain',
    )
    assert.equal(calls, 2)
    assert.equal(form.draft.description, secret)
  }
  assert.equal(
    await submit(req, cfg, async () => {
      throw Error('metadata timeout')
    }),
    'unavailable',
  )
})

test('a double tap sends once and late success preserves newer text', async () => {
  const form = new Composer()
  form.edit({ category: 'idea', description: secret, expected: '' })
  let count = 0
  const send = async () => {
    count++
    return 'sent' as const
  }
  const first = form.press(send)
  assert.equal(await form.press(send), 'ignored')
  form.edit({ ...form.draft, description: 'New draft' })
  assert.equal(await first, 'sent')
  assert.equal(count, 1)
  assert.equal(form.draft.description, 'New draft')
  assert.equal(await form.press(send), 'sent')
  assert.equal(form.draft.description, '')
})

test('a throttled GitHub 403 on either inbox call keeps the draft and gives the wait message', async () => {
  for (const leg of ['GET', 'POST'])
    for (const [name, value] of [
      ['x-ratelimit-remaining', '0'],
      ['retry-after', '120'],
      ['x-ratelimit-remaining', '95'],
    ]) {
      const form = new Composer()
      form.edit({ category: 'idea', description: secret, expected: '' })
      const calls: string[] = []
      const result = await form.press(() =>
        submit(req, cfg, async (r) => {
          calls.push(r.method)
          if (r.method === leg)
            return new Response(secret, { status: 403, headers: { [name]: value } })
          return info()
        }),
      )
      assert.equal(result, value === '95' ? 'unavailable' : 'slow')
      assert.deepEqual(calls, leg === 'GET' ? ['GET'] : ['GET', 'POST'])
      assert.equal(form.draft.description, secret)
    }
})

test('one anonymous public read serves both views and concurrent opens, no credentials or link traversal', async () => {
  const reader = new BoardReader()
  const requests: Request[] = []
  const send = async (r: Request) => {
    requests.push(r)
    return Response.json([item], { headers: { link: '<https://elsewhere.example/>; rel="next"' } })
  }
  const [ideas, news] = await Promise.all([reader.open(send), reader.open(send)])
  assert.deepEqual(ideas, { ...view, more: true })
  assert.deepEqual(news, ideas)
  assert.equal(requests.length, 1)
  const [r] = requests
  assert.equal(r.method, 'GET')
  const url = new URL(r.url)
  assert.equal(
    url.origin + url.pathname,
    'https://api.github.com/repos/theseventhwave/mycraft/issues',
  )
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    state: 'all',
    labels: 'player-visible',
    per_page: '100',
    sort: 'updated',
    direction: 'desc',
  })
  assert.equal(r.credentials, 'omit')
  assert.equal(r.redirect, 'error')
  assert.equal(r.referrerPolicy, 'no-referrer')
  assert.equal(r.body, null)
  assert.deepEqual([...r.headers], [])
})

test('curator edits and label changes appear on the next fresh read with no approval or deployment', async () => {
  const reader = new BoardReader()
  let time = 0,
    calls = 0
  let rows = [item]
  const open = () =>
    reader.open(
      async () => {
        calls++
        return Response.json(rows)
      },
      () => time,
    )
  const interval = 600_000
  assert.deepEqual(await open(), view)
  rows = [issue(line.replace('garden', 'yard'), 'building')]
  time += interval - 1
  assert.deepEqual(await open(), view)
  assert.equal(calls, 1)
  time++
  const revised = { ...card, status: 'building', summary: 'Grow blue flowers in your yard.' }
  assert.deepEqual(await open(), { ...view, cards: [revised] })
  time += interval
  rows = [] // Removing or renaming the visibility label empties the filtered response.
  assert.deepEqual(await open(), empty)
  assert.equal(calls, 3)
})

test('public issue metadata, comments, outside authors, PRs and ambiguous cards cannot supply text', () => {
  for (const bad of [
    null,
    3,
    {},
    { ...item, user: null },
    { ...item, user: { id: 7 } },
    { ...item, pull_request: {} },
    { ...item, labels: null },
    { ...item, labels: [null] },
    { ...item, labels: [{ name: 'planned' }] },
    { ...item, labels: [{ name: 'player-visible' }] },
    { ...item, labels: [...item.labels, { name: 'released' }] },
    { ...item, body: null },
    { ...item, body: item.body + marker },
    { ...item, body: 'unmarked' },
    issue(line, 'future'),
    issue('Title | First | Last'),
    issue('Title | A\nB'),
    issue(' | Blank'),
    issue('Title | '),
    issue('x'.repeat(61) + ' | Text'),
    issue('Title | ' + 'x'.repeat(181)),
  ])
    assert.deepEqual(board([bad, item]), view)
  assert.deepEqual(board([]), empty)
})

test('released cards only appear in What’s new, limited to the five latest closed releases', () => {
  const close = (i: number) => ({
    ...issue('Card ' + i + ' | Text', 'released'),
    number: i,
    state: 'closed',
    closed_at: '2026-10-0' + i + 'T12:00:00Z',
  })
  const cards = [1, 5, 2, 7, 3, 4, 6].map(close)
  const feed = board([
    { ...item, state: 'closed', closed_at: '2026-11-02T12:00:00Z' },
    issue(line, 'released'),
    ...cards,
  ])
  assert.ok(feed.kind === 'board')
  assert.deepEqual(feed.cards, [card])
  assert.deepEqual(board([issue(line, 'released')]), empty)
  assert.deepEqual(board([null, close(1)]), {
    ...empty,
    news: [{ title: 'Card 1', summary: 'Text', status: 'released' }],
  })
  assert.deepEqual(
    feed.news.map((c) => c.title),
    [7, 6, 5, 4, 3].map((n) => 'Card ' + n),
  )
  assert.deepEqual(board([issue(line, 'building')]), {
    ...view,
    cards: [{ ...card, status: 'building' }],
  })
})

test('malformed or offline reads expire old results and recover on a later visit', async () => {
  for (const invalid of [
    null,
    { version: 1, buildId: 'A' },
    { cards: [] },
    [null],
    [{ ...item, body: [] }],
    Array(101).fill(item),
  ]) {
    assert.deepEqual(board(invalid), { kind: 'unavailable' })
  }
  for (const fail of [
    async () => new Response('broken'),
    async () => new Response(null, { status: 503 }),
    async () => {
      throw Error('offline')
    },
  ]) {
    const reader = new BoardReader()
    const success = async () => Response.json([item])
    assert.deepEqual(await reader.open(success, () => 0), view)
    assert.deepEqual(await reader.open(fail, () => 600_000), { kind: 'unavailable' })
    assert.deepEqual(await reader.open(success, () => 600_001), { kind: 'unavailable' })
    assert.deepEqual(await reader.open(success, () => 660_000), view)
  }
})

test('the board respects rate-limit reset and retry headers without polling', async () => {
  for (const status of [403, 429]) {
    const reader = new BoardReader()
    let calls = 0
    const send = async () =>
      ++calls === 1
        ? new Response(secret, {
            status,
            headers: {
              'x-ratelimit-remaining': '0',
              'x-ratelimit-reset': '130',
              'retry-after': '120',
            },
          })
        : Response.json([])
    for (const when of [0, 60_000, 120_000, 129_999])
      assert.deepEqual(await reader.open(send, () => when), { kind: 'slow' })
    assert.equal(calls, 1)
    assert.deepEqual(await reader.open(send, () => 130_000), empty)
    assert.equal(calls, 2)
  }
})

test('valid exclusions alone make an empty board with normal cache lifetime', async () => {
  for (const row of [
    { ...item, pull_request: {} },
    { ...item, user: { id: 88 } },
    { ...item, labels: [] },
  ]) {
    const reader = new BoardReader()
    assert.deepEqual(
      await reader.open(
        async () => Response.json([row]),
        () => 0,
      ),
      empty,
    )
    assert.deepEqual(
      await reader.open(
        async () => Response.json([item]),
        () => 599999,
      ),
      empty,
    )
    assert.deepEqual(
      await reader.open(
        async () => Response.json([item]),
        () => 600000,
      ),
      view,
    )
  }
})

const draft = { category: 'idea' as const, description: secret, expected: '' }
function sharedTab() {
  const data = new Map<string, string>()
  const restore = () =>
    new Composer(() => ({
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => {
        data.set(k, v)
      },
      removeItem: (k) => {
        data.delete(k)
      },
    }))
  return { data, restore }
}

test('stale pages cannot send, replace or erase the current draft, even with identical text', async () => {
  for (const result of ['sent', 'locked', 'uncertain'] as const) {
    const { restore, data } = sharedTab()
    const original = restore()
    original.edit(draft)
    const pending = original.press(async () => result)
    const stale = restore()
    const next = restore()
    next.discard()
    next.edit(draft)
    await next.press(async () => 'uncertain')
    const saved = [...data]
    await pending
    assert.deepEqual([...data], saved)
    assert.equal(await stale.press(async () => assert.fail('stale send')), 'ignored')
    stale.edit({ ...draft, description: 'outdated' })
    stale.discard()
    assert.deepEqual([...data], saved)
  }
})

test('navigation detaches an old receipt and a retry warning survives undo, blank text and reload', async () => {
  const { restore } = sharedTab()
  const original = restore()
  original.edit(draft)
  const pending = original.press(async () => 'sent')
  original.detach()
  await pending
  const current = restore()
  assert.deepEqual(current.draft, draft)
  assert.equal(current.possible, true)
  for (const description of [secret + '!', secret, '', secret + ' ']) {
    current.edit({ ...draft, description })
    assert.equal(restore().possible, true)
  }
  await current.press(async () => 'unavailable')
  assert.equal(restore().possible, true)
  await current.press(async () => 'sent')
  assert.equal(restore().possible, false)
  assert.equal(restore().draft.description, '')
})

test('restore warns during or after uncertain sends, discard and success clear that draft', async () => {
  const { data, restore } = sharedTab()
  const form = restore()
  form.edit(draft)
  assert.deepEqual(restore().draft, draft)
  assert.equal(restore().possible, false)
  await form.press(async () => {
    assert.equal(restore().possible, true)
    assert.equal(restore().busy, false)
    return 'uncertain'
  })
  const next = restore()
  assert.equal(next.possible, true)
  await next.press(async () => 'locked')
  assert.equal(restore().possible, true)
  next.discard()
  assert.equal(data.size, 0)
  assert.equal(restore().draft.description, '')
  next.edit(draft)
  await next.press(async () => 'locked')
  assert.equal(restore().possible, false)
  await next.press(async () => 'sent')
  assert.equal(data.size, 0)
  const denied = new Composer(() => {
    throw Error()
  })
  denied.edit(draft)
  assert.equal(denied.storageFailed, true)
  assert.equal(denied.draft.description, secret)
})

test('finite deadlines distinguish a stalled metadata check from a lost issue or browser receipt', async () => {
  const stall = (r: Request) =>
    new Promise<Response>((_, reject) => {
      const timer = setTimeout(() => reject(Error('unexpected stall')), 1000)
      r.signal.addEventListener('abort', () => {
        clearTimeout(timer)
        reject(r.signal.reason)
      })
    })
  for (const leg of ['GET', 'POST', 'browser']) {
    const form = new Composer()
    form.edit(draft)
    let calls = 0
    const start = Date.now()
    const result = await form.press((d) =>
      leg === 'browser'
        ? postFeedback(origin, d, code, async (r) => stall(r as Request), 10)
        : submit(
            req,
            cfg,
            async (r) => {
              calls++
              return r.method === leg ? stall(r) : info()
            },
            10,
          ),
    )
    assert.ok(Date.now() - start < 900)
    assert.equal(calls, leg === 'browser' ? 0 : leg === 'POST' ? 2 : 1)
    assert.equal(result, leg === 'GET' ? 'unavailable' : 'uncertain')
    assert.equal(form.possible, leg !== 'GET')
    assert.equal(form.busy, false)
    assert.deepEqual(form.draft, draft)
  }
})

test('CORS covers preflight, receipts and failures, and invalid or oversized requests never reach GitHub', async () => {
  const url = 'https://inbox.example/api/feedback'
  let calls = 0
  async function check(
    status: number,
    method = 'POST',
    body: string | undefined = req.body,
    from = origin,
    type = 'application/json',
  ) {
    const response = await handle(
      new Request(url, {
        method,
        body: method === 'POST' ? body : undefined,
        headers: { origin: from, 'content-type': type },
      }),
      cfg,
      async (r) => {
        calls++
        return r.method === 'POST' ? receipt() : info()
      },
    )
    assert.equal(response.status, status)
    assert.equal(
      response.headers.get('access-control-allow-origin'),
      from === origin ? origin : null,
    )
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.equal(response.headers.get('vary'), 'Origin')
    return response
  }
  const pre = await check(204, 'OPTIONS')
  assert.equal(pre.headers.get('access-control-allow-methods'), 'POST')
  assert.equal(pre.headers.get('access-control-allow-headers'), 'Content-Type')
  await check(403, 'POST', undefined, 'https://other.example')
  await check(403, 'POST', '{}')
  await check(405, 'GET')
  await check(400, 'POST', req.body, origin, 'text/plain')
  await check(400, 'POST', req.body + ' '.repeat(4096))
  assert.equal(calls, 0)
  assert.deepEqual(await (await check(201)).json(), { result: 'sent' })
  assert.equal(calls, 2)
})

test('client sends only the chosen fields and treats an unreadable or unexpected reply as uncertain', async () => {
  const url = 'https://service.example/api/feedback'
  const changed = { ...draft, expected: 'hidden bug detail' }
  for (const reply of [
    Response.json({ result: 'sent' }),
    new Response(null, { status: 201 }),
    Response.json({ result: 'invalid' }, { status: 500 }),
  ]) {
    const result = await postFeedback(url, changed, code, async (input) => {
      assert.ok(input instanceof Request)
      assert.equal(input.url, url)
      assert.equal(input.credentials, 'omit')
      assert.equal(input.redirect, 'error')
      assert.equal(input.referrerPolicy, 'no-referrer')
      assert.deepEqual(await input.json(), {
        category: idea.category,
        description: secret,
        ticket: code,
      })
      return reply
    })
    assert.equal(result, 'uncertain')
  }
})

test('preview and unconfigured Vercel entry points refuse private submissions', async (t) => {
  const { default: service } = await import('../feedback/api/feedback.ts')
  const save = { ...process.env }
  t.after(() => {
    process.env = save
  })
  const request = () =>
    new Request('https://example.test/api/feedback', {
      method: 'POST',
      headers: { origin: 'https://theseventhwave.github.io', 'content-type': 'application/json' },
      body: req.body,
    })
  process.env = { VERCEL_ENV: 'preview', FEEDBACK_ENABLED: 'true', FEEDBACK_CLUB_CODE: 'wrong' }
  assert.equal((await service.fetch(request())).status, 503)
  process.env = { VERCEL_ENV: 'production', FEEDBACK_ENABLED: 'false', FEEDBACK_CLUB_CODE: 'wrong' }
  assert.equal((await service.fetch(request())).status, 503)
  process.env = { VERCEL_ENV: 'production', FEEDBACK_ENABLED: 'true', FEEDBACK_CLUB_CODE: code }
  assert.equal((await service.fetch(request())).status, 503)
})

test('club entry works independently of feedback, and rotation rejects the old pass', async () => {
  const settings = { ...cfg, signingKey: 'local-only' }
  let calls = 0
  async function post(payload: unknown, overrides = {}, from = origin) {
    return handle(
      new Request('https://service.example/api/feedback', {
        method: 'POST',
        headers: { origin: from, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }),
      { ...settings, ...overrides },
      async (r) => {
        calls++
        return r.method === 'GET' ? info() : receipt()
      },
    )
  }
  const join = { action: 'join', code }
  for (const invalid of [
    { action: 'join', code: 'wrong' },
    { action: 'join', ticket: 'forged' },
    { ...join, ticket: 'extra' },
    { ...join, description: 'extra' },
  ]) {
    assert.equal((await post(invalid)).status, 403)
  }
  assert.equal((await post(join, {}, 'https://wrong.example')).status, 403)
  assert.equal((await post(join, { signingKey: undefined })).status, 503)
  assert.equal((await post(join, { code: '' })).status, 503)
  const response = await post(join, { enabled: false, token: '' })
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const { ticket, result } = await response.json()
  assert.equal(result, 'joined')
  assert.match(ticket, /^[a-f0-9]{64}$/)
  assert.equal((await post({ action: 'join', ticket })).status, 200)
  const message = { ticket, category: 'idea', description: secret }
  for (const patch of [{ code: 'new code' }, { signingKey: 'new key' }]) {
    assert.equal((await post({ action: 'join', ticket }, patch)).status, 403)
    assert.equal((await post(message, patch)).status, 403)
  }
  const pause = await post(message, { enabled: false })
  assert.equal(pause.status, 503)
  assert.deepEqual(await pause.json(), { result: 'paused' })
  assert.equal(calls, 0)
  assert.equal((await post(message)).status, 201)
  assert.equal(calls, 2)
})
