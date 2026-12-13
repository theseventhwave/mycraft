// All requests go to synthetic transports. No network or live credentials.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Composer, submit } from './feedback/model.ts'
import { board, BoardReader } from './feedback/board.ts'

const origin = 'https://game.example',
  code = 'fixture-only',
  token = 'fake-token'
const repo = { owner: 'example', ownerId: 101, name: 'inbox', id: 13 }
const cfg = { code, origin, enabled: true, inbox: repo, token }
const secret = 'SYNTHETIC_UNREVIEWED_TEXT'
const idea = { category: 'idea', description: secret, code }
const req = { origin, allowed: true, body: JSON.stringify(idea) }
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

test('bad input, missing settings and rate limits make no GitHub requests', async () => {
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
  assert.equal(await submit({ ...req, allowed: false }, cfg, send), 'slow')
  assert.equal(await submit({ ...req, origin: 'https://other.example' }, cfg, send), 'locked')
  for (const patch of [
    { enabled: false },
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
    form.edit(secret)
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
    assert.equal(form.text, secret)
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
    form.edit(secret)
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
    assert.equal(form.text, secret)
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
  form.edit(secret)
  let count = 0
  const send = async () => {
    count++
    return 'sent' as const
  }
  const first = form.press(send)
  assert.equal(await form.press(send), 'ignored')
  form.edit('New draft')
  assert.equal(await first, 'sent')
  assert.equal(count, 1)
  assert.equal(form.text, 'New draft')
  assert.equal(await form.press(send), 'sent')
  assert.equal(form.text, '')
})

test('a throttled GitHub 403 on either inbox call keeps the draft and gives the wait message', async () => {
  for (const leg of ['GET', 'POST'])
    for (const [name, value] of [
      ['x-ratelimit-remaining', '0'],
      ['retry-after', '120'],
      ['x-ratelimit-remaining', '95'],
    ]) {
      const form = new Composer()
      form.edit(secret)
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
      assert.equal(form.text, secret)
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

test('only a manual released label means ready, recent closed releases fill What’s new', () => {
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
  assert.equal(feed.cards[0].status, 'planned')
  assert.equal(feed.cards[1].status, 'released')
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
