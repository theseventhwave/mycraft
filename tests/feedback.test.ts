// Synthetic only. No GitHub, Vercel, game build, filesystem or browser needed.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { board, Composer, refresh, submit } from './feedback/model.ts'

const origin = 'https://game.example'
const code = 'fixture-only'
const owner = 42
const id = 17
const secret = 'SYNTHETIC_UNREVIEWED_TEXT'
const idea = { category: 'idea', description: secret, code }
const req = { origin, allowed: true, body: JSON.stringify(idea) }
const project = { kind: 'project', owner: 'fake-owner', id: 'fake-project' } as const
const repo = { kind: 'repo', owner: 'example', name: 'inbox', id: 13 } as const
const cfg = { code, origin, enabled: true, inbox: project }
const projectInfo = {
  id: project.id,
  owner: { id: project.owner },
  public: false,
  viewerCanUpdate: true,
  closed: false,
}
const repoInfo = {
  id: 13,
  full_name: 'example/inbox',
  private: true,
  visibility: 'private',
  archived: false,
  has_issues: true,
}
const draft = { projectItem: { id: 'synthetic-item' } }
const ok = (body: unknown) => ({ status: 200, body })
const info = (node: unknown) => ok({ data: { node } })
const received = ok({ data: { addProjectV2DraftIssue: draft } })
const target = '/repos/example/inbox'
const next = { title: 'Playtest · idea', body: '    ' + secret }
const card = { title: 'More flowers', summary: 'Grow blue flowers in your garden.', status: 'idea' }
const marker = '<!-- player-card -->'
function issue(data: object = card) {
  return {
    number: id,
    user: { id: owner, login: 'exclude-author' },
    labels: [{ name: 'player-visible' }],
    title: 'exclude-title',
    body: 'exclude-body' + marker + JSON.stringify(data) + marker + 'exclude-discussion',
    comments: ['exclude-comment'],
  }
}

test('one idea creates a draft in the selected private Project, then a separate summary goes live', async () => {
  const calls: unknown[] = []
  const result = await submit(req, cfg, async (method, path, data) => {
    const { query, variables } = data as { query: string; variables: unknown }
    assert.ok(!query.includes(secret) && !query.includes(code))
    assert.match(query, calls.length === 0 ? /^query Inbox/ : /^mutation Submit/)
    calls.push([method, path, variables])
    return calls.length === 1 ? info(projectInfo) : received
  })
  assert.deepEqual(calls, [
    ['POST', '/graphql', { id: project.id }],
    ['POST', '/graphql', { input: { projectId: project.id, ...next } }],
  ])
  assert.equal(result, 'sent')
  assert.deepEqual(board([], owner, new Map()).cards, [])
  const published = board([issue()], owner, new Map())
  assert.deepEqual(published, { version: 1, cards: [{ id, ...card }] })
  assert.ok(!JSON.stringify(published).includes(secret))
})

test('the private repository option limits a bug report to the configured issue path and text', async () => {
  const calls: unknown[] = []
  const body = JSON.stringify({
    code,
    category: 'bug',
    description: 'I fell.\n\n#42',
    expected: 'Stay on the bridge.',
  })
  const result = await submit(
    { ...req, body },
    { ...cfg, inbox: repo },
    async (method, path, data) => {
      calls.push([method, path, data])
      return method === 'GET' ? ok(repoInfo) : { status: 201, body: { number: 14 } }
    },
  )
  assert.equal(result, 'sent')
  assert.deepEqual(calls, [
    ['GET', target, undefined],
    [
      'POST',
      target + '/issues',
      {
        title: 'Playtest · bug',
        body: '    I fell.\n    \n    #42\n    \n    Expected\n    Stay on the bridge.',
      },
    ],
  ])
})

test('blocked, malformed and oversize submissions never contact an inbox', async () => {
  let calls = 0
  const send = async () => {
    calls++
    return received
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
  assert.equal(await submit({ ...req, body: '{' }, cfg, send), 'invalid')
  assert.equal(await submit({ ...req, body: ' '.repeat(4096) + req.body }, cfg, send), 'invalid')
  assert.equal(await submit({ ...req, allowed: false }, cfg, send), 'slow')
  assert.equal(await submit({ ...req, origin: 'https://other.example' }, cfg, send), 'locked')
  assert.equal(await submit(req, { ...cfg, enabled: false }, send), 'unavailable')
  assert.equal(await submit(req, { ...cfg, code: '' }, send), 'unavailable')
  assert.equal(calls, 0)
})

test('both inboxes refuse a public, wrong, unusable or unverifiable destination', async () => {
  for (const inbox of [project, repo]) {
    const checks =
      inbox === project
        ? [
            { public: true },
            { public: undefined },
            { owner: { id: 'other' } },
            { id: 'other' },
            { closed: true },
            { viewerCanUpdate: false },
          ].map((p) => info({ ...projectInfo, ...p }))
        : [
            { private: false },
            { visibility: 'public' },
            { full_name: 'example/public' },
            { id: 2 },
            { archived: true },
            { has_issues: false },
          ].map((p) => ok({ ...repoInfo, ...p }))
    for (const read of [
      ...checks,
      ok({}),
      { status: 301, body: {} },
      { status: 403, body: {} },
      ok({ data: { node: projectInfo }, errors: [{}] }),
    ]) {
      let calls = 0
      const result = await submit(req, { ...cfg, inbox }, async () => {
        calls++
        return read
      })
      assert.equal(result, 'unavailable')
      assert.equal(calls, 1)
    }
  }
})

test('missing receipts, partial GraphQL errors and ambiguous timeouts never confirm or resend', async () => {
  for (const inbox of [project, repo]) {
    for (const response of [
      ok({ data: { addProjectV2DraftIssue: draft }, errors: [{ message: secret }] }),
      ok({}),
      { status: 201, body: {} },
      undefined,
    ]) {
      let calls = 0
      const result = await submit(req, { ...cfg, inbox }, async () => {
        if (++calls === 1) return inbox === project ? info(projectInfo) : ok(repoInfo)
        if (!response) throw Error(secret)
        return response
      })
      assert.equal(result, 'uncertain')
      assert.equal(calls, 2)
    }
  }
})

test('a double tap sends once, late success preserves newer text and retry is explicit', async () => {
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
  for (const result of ['invalid', 'locked', 'slow', 'unavailable', 'uncertain'] as const) {
    assert.equal(await form.press(async () => result), result)
    assert.equal(form.text, 'New draft')
  }
  assert.equal(await form.press(send), 'sent')
  assert.equal(form.text, '')
})

test('unapproved, ambiguous and malformed public cards are omitted', () => {
  const item = issue()
  for (const bad of [
    { ...item, labels: [] },
    { ...item, user: { id: 5 } },
    { ...item, pull_request: {} },
    { ...item, body: item.body + marker },
    { ...item, body: marker + 'oops' + marker },
    issue({ ...card, extra: secret }),
    issue({ ...card, status: 'done' }),
    issue({ ...card, title: 'x'.repeat(61) }),
    issue({ ...card, summary: '  ' }),
  ]) {
    assert.deepEqual(board([bad], owner, new Map()).cards, [])
  }
})

test('ready follows the verified game through rollback, unlabelling removes a card, game bytes stay fixed', () => {
  const item = issue({ ...card, status: 'ready' })
  const files = new Map([
    ['index.html', 'published'],
    ['game.js', 'approved game'],
    ['board.json', 'old'],
  ])
  const snapshot = { verified: true, files, released: new Map([[id, '2026-12-12']]) }
  const deployed = refresh(snapshot, [item], owner)
  assert.deepEqual(JSON.parse(deployed.get('board.json')!).cards, [
    { id, ...card, status: 'ready', released: '2026-12-12' },
  ])
  const rollback = refresh({ ...snapshot, released: new Map() }, [item], owner)
  assert.deepEqual(JSON.parse(rollback.get('board.json')!).cards, [
    { id, ...card, status: 'building' },
  ])
  const removed = refresh(snapshot, [{ ...item, labels: [] }], owner)
  assert.deepEqual(JSON.parse(removed.get('board.json')!).cards, [])
  for (const result of [deployed, rollback, removed]) {
    assert.equal(result.get('index.html'), 'published')
    assert.equal(result.get('game.js'), 'approved game')
  }
  assert.equal(files.get('board.json'), 'old')
  assert.throws(() => refresh({ ...snapshot, verified: false }, [item], owner))
})
