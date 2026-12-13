// Executable design for #19. No network, token, production route or game imports.
// The host supplies a bounded request body, the firewall result and a fake GitHub.
type Inbox =
  | { kind: 'project'; owner: string; id: string }
  | { kind: 'repo'; owner: string; name: string; id: number }

type Reply = { status: number; body: unknown }
type Exchange = (method: 'GET' | 'POST', path: string, data?: unknown) => Promise<Reply>
type Settings = { inbox: Inbox; code: string; origin: string; enabled: boolean }
type Attempt = { origin: string; allowed: boolean; body: string }
type Result = 'sent' | 'invalid' | 'locked' | 'slow' | 'unavailable' | 'uncertain'

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
function exact(value: Record<string, unknown>, keys: string[]) {
  return Object.keys(value).length === keys.length && keys.every((k) => Object.hasOwn(value, k))
}
function plain(value: unknown, max: number): value is string {
  return (
    typeof value === 'string' &&
    !!value.trim() &&
    Array.from(value).length <= max &&
    !/[\p{Cc}\p{Bidi_Control}]/u.test(value.replaceAll('\n', ''))
  )
}

const query = `query Inbox($id: ID!) {
  node(id: $id) { ... on ProjectV2 { id public closed viewerCanUpdate owner { ... on User { id } } } }
}`
const mutation = `mutation Submit($input: AddProjectV2DraftIssueInput!) {
  addProjectV2DraftIssue(input: $input) { projectItem { id } }
}`
function graphql(reply: Reply) {
  if (reply.status !== 200 || !record(reply.body) || 'errors' in reply.body) return
  if (record(reply.body.data)) return reply.body.data
}

// Simulate a visibility read followed by exactly one write to the configured destination.
async function deliver(inbox: Inbox, send: Exchange, title: string, body: string): Promise<Result> {
  let attempted = false
  try {
    if (inbox.kind === 'project') {
      const read = await send('POST', '/graphql', { query, variables: { id: inbox.id } })
      const project = graphql(read)?.node
      if (
        !record(project) ||
        project.id !== inbox.id ||
        !record(project.owner) ||
        project.owner.id !== inbox.owner ||
        project.public !== false ||
        project.closed !== false ||
        project.viewerCanUpdate !== true
      )
        return 'unavailable'
      attempted = true
      const input = { projectId: inbox.id, title, body }
      const write = await send('POST', '/graphql', { query: mutation, variables: { input } })
      const receipt = graphql(write)?.addProjectV2DraftIssue
      return record(receipt) && record(receipt.projectItem) && plain(receipt.projectItem.id, 200)
        ? 'sent'
        : 'uncertain'
    }
    const path = '/repos/' + inbox.owner + '/' + inbox.name
    const { status, body: repo } = await send('GET', path)
    if (
      status !== 200 ||
      !record(repo) ||
      repo.id !== inbox.id ||
      repo.full_name !== inbox.owner + '/' + inbox.name ||
      repo.private !== true ||
      repo.visibility !== 'private' ||
      repo.archived !== false ||
      repo.has_issues !== true
    )
      return 'unavailable'
    attempted = true
    const write = await send('POST', path + '/issues', { title, body })
    return write.status === 201 &&
      record(write.body) &&
      typeof write.body.number === 'number' &&
      Number.isSafeInteger(write.body.number) &&
      write.body.number > 0
      ? 'sent'
      : 'uncertain'
  } catch {
    return attempted ? 'uncertain' : 'unavailable'
  }
}

export async function submit(req: Attempt, cfg: Settings, send: Exchange): Promise<Result> {
  if (!req.allowed) return 'slow'
  if (!cfg.enabled || !cfg.code || !cfg.origin) return 'unavailable'
  if (req.origin !== cfg.origin) return 'locked'
  if (new TextEncoder().encode(req.body).length > 4096) return 'invalid'
  let data: unknown
  try {
    data = JSON.parse(req.body)
  } catch {
    return 'invalid'
  }
  if (!record(data) || data.code !== cfg.code) return 'locked'
  const { category, description, expected } = data
  if (category !== 'idea' && category !== 'bug' && category !== 'change') return 'invalid'
  const keys = ['code', 'category', 'description']
  if (category === 'bug') keys.push('expected')
  if (!exact(data, keys) || !plain(description, 400)) return 'invalid'
  let text = description.trim()
  if (category === 'bug') {
    if (!plain(expected, 200)) return 'invalid'
    text += '\n\nExpected\n' + expected.trim()
  }
  // Indent every line as literal Markdown, including after a blank line.
  return deliver(
    cfg.inbox,
    send,
    'Playtest · ' + category,
    text
      .split('\n')
      .map((line) => '    ' + line)
      .join('\n'),
  )
}

// One local draft per tab in this model. A late receipt only clears its own revision.
export class Composer {
  text = ''
  private revision = 0
  busy = false
  edit(text: string) {
    this.text = text
    this.revision++
  }
  async press(send: (text: string) => Promise<Result>) {
    if (this.busy || !this.text.trim()) return 'ignored'
    this.busy = true
    const submitted = this.revision
    try {
      const result = await send(this.text)
      if (result === 'sent' && submitted === this.revision) this.edit('')
      return result
    } catch {
      return 'uncertain'
    } finally {
      this.busy = false
    }
  }
}

type Issue = {
  number: number
  user: { id: number }
  labels: { name: string }[]
  body: string
  pull_request?: unknown
}
type Card = { id: number; title: string; summary: string; status: string; released?: string }

// Input is a complete public issue listing. No access to the private inbox.
// The release snapshot maps issue numbers to verified dates for this game build.
export function board(issues: Issue[], owner: number, released: ReadonlyMap<number, string>) {
  const cards: Card[] = []
  for (const issue of issues) {
    if (
      'pull_request' in issue ||
      issue.user?.id !== owner ||
      !issue.labels.some((l) => l.name === 'player-visible')
    )
      continue
    const parts = issue.body?.split('<!-- player-card -->')
    if (parts?.length !== 3) continue
    let data: unknown
    try {
      data = JSON.parse(parts[1])
    } catch {
      continue
    }
    if (!record(data) || !exact(data, ['title', 'summary', 'status'])) continue
    const { title, summary, status } = data
    if (
      !plain(title, 60) ||
      !plain(summary, 180) ||
      typeof status !== 'string' ||
      !['idea', 'considering', 'planned', 'building', 'ready'].includes(status)
    )
      continue
    const date = released.get(issue.number)
    const card: Card = { id: issue.number, title, summary, status }
    if (status === 'ready') {
      if (date) card.released = date
      else card.status = 'building'
    }
    cards.push(card)
  }
  return { version: 1, cards: cards.sort((a, b) => a.id - b.id) }
}

// Run only from the last verified release snapshot, never a checkout of master.
export function refresh(
  snapshot: {
    verified: boolean
    files: ReadonlyMap<string, string>
    released: ReadonlyMap<number, string>
  },
  issues: Issue[],
  owner: number,
) {
  if (!snapshot.verified) throw Error('No verified game snapshot')
  const files = new Map(snapshot.files)
  files.set('board.json', JSON.stringify(board(issues, owner, snapshot.released)))
  return files
}
