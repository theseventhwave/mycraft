// All requests go to synthetic transports. No network or live credentials.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Composer, submit } from './feedback/model.ts'
import {
  revoke,
  approve,
  board,
  display,
  refresh,
  PagesQueue,
  type Snapshot,
} from './feedback/board.ts'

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
const owner = 42
const dispatch = { actor: owner, attempt: 1, ref: 'refs/heads/master' }
const marker = '<!-- player-card -->'
const line = 'ready | Blue flowers | Grow blue flowers in your garden.'
function issue(text = line) {
  return {
    id: 1234,
    number: 17,
    user: { id: owner, login: 'exclude-author' },
    labels: [{ name: 'player-visible' }],
    title: 'exclude-title',
    body: 'exclude-body' + marker + '\n' + text + '\n' + marker + 'exclude-discussion',
    comments: ['exclude-comment'],
  }
}
const item = issue()
const approved = approve(new Map(), owner, dispatch, item, line)
const date = '2026-12-12'
function game(buildId: string): Snapshot {
  return {
    buildId,
    files: new Map([
      ['build.txt', buildId],
      ['index.html', 'published'],
      ['game.js', 'game-' + buildId],
    ]),
    released: new Map([[item.id, { line, date }]]),
  }
}
const a = game('A'),
  b = game('B')
const state = { paused: false, active: a, approvals: approved }
const ready = {
  id: 17,
  title: 'Blue flowers',
  summary: 'Grow blue flowers in your garden.',
  status: 'ready',
  released: date,
}

test('a private issue receives the submission, only an independently approved card reaches Pages', async () => {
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
  assert.deepEqual(board([item], owner, new Map(), a).cards, [])
  const output = refresh(state, [item], owner)!.get('board.json')!
  assert.deepEqual(JSON.parse(output), { version: 1, buildId: 'A', cards: [ready] })
  for (const value of [token, secret, code, 'exclude-']) assert.ok(!output.includes(value))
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

test('edits invalidate the card, reapproval needs the exact reviewed line and an authorized actor', () => {
  for (const changed of [
    line.replace('Blue', 'Red'),
    line.replace('garden', 'pond'),
    line.replace('ready', 'planned'),
  ]) {
    const edit = issue(changed)
    assert.deepEqual(board([edit], owner, approved, a).cards, [])
    assert.throws(() => approve(approved, owner, dispatch, edit, line))
    assert.throws(() => approve(approved, owner, { ...dispatch, actor: 7 }, edit, changed))
    const next = approve(approved, owner, dispatch, edit, changed)
    const cards = board([edit], owner, next, a).cards
    assert.equal(cards.length, 1)
    assert.equal(cards[0].status, changed.startsWith('ready') ? 'building' : 'planned')
    assert.equal(cards[0].released, undefined)
    assert.deepEqual(board([item], owner, next, a).cards, [])
  }
  // Changes outside the player fields cannot publish discussion or alter approval.
  assert.deepEqual(board([{ ...item, body: item.body + 'more notes' }], owner, approved, a).cards, [
    ready,
  ])
})

test('only fresh owner dispatches from master can approve or revoke a card', () => {
  for (const run of [
    { ...dispatch, actor: 7 },
    { ...dispatch, attempt: 2 },
    { ...dispatch, ref: 'refs/heads/demo' },
  ]) {
    assert.throws(() => approve(new Map(), owner, run, item, line))
    assert.throws(() => revoke(approved, owner, run, item.id))
  }
  const revoked = revoke(approved, owner, dispatch, item.id)
  assert.deepEqual(board([item], owner, revoked, a).cards, [])
  assert.deepEqual(board([item], owner, approved, a).cards, [ready])
})

test('invalid cards, copied approvals, pull requests, missing labels and non-owner issues stay out', () => {
  for (const bad of [
    { ...item, id: 80 },
    { ...item, labels: [] },
    { ...item, user: { id: 5 } },
    { ...item, pull_request: {} },
    { ...item, body: item.body + marker },
    { ...item, body: null },
  ]) {
    assert.deepEqual(board([bad], owner, approved, a).cards, [])
  }
  for (const text of [
    '{"title":"T","summary":"First","summary":"Last","status":"ready"}',
    '{"title":"T","summary":"Text","status":"idea","status":"ready"}',
    'ready | T | First | Second',
    'idea | ready | T | Text',
    'idea | T | First\nSecond',
    'done | T | Text',
    'idea | | Text',
    'idea | T | ',
    'idea | ' + 'x'.repeat(61) + ' | Text',
    'idea | T | ' + 'x'.repeat(181),
  ]) {
    // Even a matching record cannot turn a malformed line into a card.
    assert.throws(() => approve(approved, owner, dispatch, issue(text), text.trim()))
    assert.deepEqual(board([issue(text)], owner, new Map([[item.id, text.trim()]]), a).cards, [])
  }
})

test('equal cards on different builds prompt the open game in both directions across rollback', () => {
  const first = board([item], owner, approved, a),
    second = board([item], owner, approved, b)
  assert.deepEqual(first.cards, second.cards)
  assert.notEqual(first.buildId, second.buildId)
  assert.deepEqual(display('A', first), { view: 'board', cards: [ready] })
  assert.deepEqual(display('A', second), { view: 'save-and-reopen', cards: [] })
  assert.deepEqual(display('B', first), { view: 'save-and-reopen', cards: [] })
  assert.equal(display('A', first).view, 'board')
  assert.equal(display('A', { ...first, buildId: '' }).view, 'unavailable')
  const older = board([item], owner, approved, { ...a, released: new Map() })
  assert.equal(older.cards[0].status, 'building')
  assert.equal(older.cards[0].released, undefined)
})

test('running refresh, queued manual release and burst of edits preserve the release and read fresh state', () => {
  const store = { current: state }
  const queue = new PagesQueue(store)
  let issues = [item],
    reads = 0
  const read = () => {
    reads++
    return { issues, owner }
  }
  queue.request({ kind: 'refresh' })
  const initial = queue.start(read)
  assert.ok(initial?.kind === 'refresh')
  assert.equal(initial.files?.get('game.js'), 'game-A')
  queue.request({ kind: 'release', buildId: 'B' })
  for (let n = 0; n < 200; n++) queue.request({ kind: 'refresh' })
  assert.throws(() => queue.start(read), /busy/)
  queue.finish()
  assert.deepEqual(queue.start(read), { kind: 'release', buildId: 'B' })
  assert.equal(reads, 1)
  assert.equal(store.current.paused, true)
  issues = [{ ...item, labels: [] }]
  queue.finish(b)
  const final = queue.start(read)
  assert.ok(final?.kind === 'refresh')
  assert.equal(reads, 2)
  assert.deepEqual(JSON.parse(final.files!.get('board.json')!), {
    version: 1,
    buildId: 'B',
    cards: [],
  })
  for (const [name, bytes] of b.files) assert.equal(final.files!.get(name), bytes)
  assert.equal(b.files.has('board.json'), false)
  queue.finish()
  assert.equal(queue.start(read), undefined)
})

test('interrupted release blocks a stale but internally valid snapshot until explicitly recovered', () => {
  const store = { current: state }
  const queue = new PagesQueue(store)
  const read = () => ({ issues: [item], owner })
  queue.request({ kind: 'release', buildId: 'B' })
  assert.equal(queue.start(read)?.kind, 'release')
  // Lose the entire runner after B might have gone live. A still hashes correctly.
  const retry = new PagesQueue(store)
  assert.equal(store.current.active, a)
  retry.request({ kind: 'refresh' })
  assert.deepEqual(retry.start(read), { kind: 'refresh', files: undefined })
  retry.finish()
  assert.equal(refresh(store.current, [item], owner), undefined)
  retry.request({ kind: 'release', buildId: 'B' })
  retry.start(read)
  assert.throws(() => retry.finish(a), /Wrong release/)
  assert.ok(store.current.paused)
  retry.request({ kind: 'release', buildId: 'B' })
  retry.start(read)
  retry.finish(b)
  const restored = retry.start(read)
  assert.ok(restored?.kind === 'refresh')
  assert.equal(restored.files?.get('game.js'), 'game-B')
  assert.throws(() => refresh({ ...state, active: undefined }, [item], owner))
  assert.throws(() => refresh({ ...state, active: { ...b, files: a.files } }, [item], owner))
})

test('incomplete issue scans publish nothing and release the lock for the next job', () => {
  const queue = new PagesQueue({ current: state })
  queue.request({ kind: 'refresh' })
  queue.request({ kind: 'release', buildId: 'B' })
  assert.throws(
    () =>
      queue.start(() => {
        throw Error('Missing page')
      }),
    /Missing page/,
  )
  const read = () => ({ issues: [item], owner })
  assert.equal(queue.start(read)?.kind, 'release')
  queue.finish()
  queue.request({ kind: 'refresh' })
  assert.deepEqual(queue.start(read), { kind: 'refresh', files: undefined })
})
