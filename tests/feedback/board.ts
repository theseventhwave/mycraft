// Public side of the dry run. No access to submissions or inbox credentials.
type Issue = {
  id: number
  number: number
  user: { id: number }
  labels: { name: string }[]
  body: string | null
  pull_request?: unknown
}
type Card = { id: number; title: string; summary: string; status: string; released?: string }
type Board = { version: 1; buildId: string; cards: Card[] }

function readCard(issue: Issue, owner: number) {
  if (
    !Number.isSafeInteger(issue.id) ||
    issue.id <= 0 ||
    !Number.isSafeInteger(issue.number) ||
    issue.number <= 0 ||
    'pull_request' in issue ||
    issue.user?.id !== owner ||
    !issue.labels.some((l) => l.name === 'player-visible')
  )
    return
  // Three positional slots, one line. Never interpret a JSON object or
  // silently pick the last value of a repeated field.
  const parts = issue.body?.split('<!-- player-card -->')
  if (parts?.length !== 3) return
  const line = parts[1].trim()
  const fields = line.split('|')
  if (fields.length !== 3 || /[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(line)) return
  const [status, title, summary] = fields.map((s) => s.trim())
  if (
    !['idea', 'considering', 'planned', 'building', 'ready'].includes(status) ||
    !title ||
    !summary ||
    Array.from(title).length > 60 ||
    Array.from(summary).length > 180
  )
    return
  return { line, status, title, summary }
}

// The trusted dispatch carries the exact line reviewed by the owner.
// Only this path writes approvals. Issue refreshes can only read them.
type Approvals = ReadonlyMap<number, string>
type Dispatch = { actor: number; attempt: number; ref: string }
function checkOwner(owner: number, run: Dispatch) {
  if (
    !Number.isSafeInteger(owner) ||
    owner <= 0 ||
    run.actor !== owner ||
    run.attempt !== 1 ||
    run.ref !== 'refs/heads/master'
  )
    throw Error('Owner approval required')
}
export function approve(
  previous: Approvals,
  owner: number,
  run: Dispatch,
  issue: Issue,
  reviewed: string,
) {
  checkOwner(owner, run)
  const current = readCard(issue, owner)
  if (!current || current.line !== reviewed) throw Error('Review the current card')
  return new Map(previous).set(issue.id, reviewed)
}
export function revoke(previous: Approvals, owner: number, run: Dispatch, id: number) {
  checkOwner(owner, run)
  const next = new Map(previous)
  next.delete(id)
  return next
}

export type Snapshot = {
  buildId: string
  files: ReadonlyMap<string, string>
  // Verified release dates belong to this build and this exact ready card.
  released: ReadonlyMap<number, { line: string; date: string }>
}
export type State = { paused: boolean; active?: Snapshot; approvals: Approvals }

export function board(
  issues: Issue[],
  owner: number,
  approved: Approvals,
  snapshot: Snapshot,
): Board {
  const cards: Card[] = []
  for (const issue of issues) {
    const parsed = readCard(issue, owner)
    if (!parsed || approved.get(issue.id) !== parsed.line) continue
    const { line, status, title, summary } = parsed
    const card: Card = { id: issue.number, status, title, summary }
    if (status === 'ready') {
      const release = snapshot.released.get(issue.id)
      if (release?.line === line) card.released = release.date
      else card.status = 'building'
    }
    cards.push(card)
  }
  return { version: 1, buildId: snapshot.buildId, cards: cards.sort((a, b) => a.id - b.id) }
}

// A browser with an older or rolled-back game must never show mismatched
// cards as playable. The caller offers a prompt and leaves the world alone.
export function display(gameBuild: string, feed: Board) {
  if (feed.version !== 1 || !gameBuild || !feed.buildId) return { view: 'unavailable', cards: [] }
  if (gameBuild !== feed.buildId) return { view: 'save-and-reopen', cards: [] }
  return { view: 'board', cards: feed.cards }
}

// Only run this inside the shared Pages lock. Read one current record.
// The snapshot loader is responsible for checking the file hashes.
function check(snapshot?: Snapshot): asserts snapshot is Snapshot {
  if (!snapshot?.buildId || snapshot.files.get('build.txt') !== snapshot.buildId)
    throw Error('Missing or inconsistent active game')
}
export function refresh(state: State, issues: Issue[], owner: number) {
  if (state.paused !== false) return
  const snapshot = state.active
  check(snapshot)
  const files = new Map(snapshot.files)
  files.set('board.json', JSON.stringify(board(issues, owner, state.approvals, snapshot)))
  return files
}

// Model the shared FIFO lock and a separate refresh-only coalescer.
// Waiters carry intent, never a game snapshot or an issue listing.
type Work = { kind: 'refresh' } | { kind: 'release'; buildId: string }
export class PagesQueue {
  private waiting: Work[] = []
  private running?: Work
  // This store survives loss of the runner. Only replace the whole record.
  private store: { current: State }
  constructor(store: { current: State }) {
    this.store = store
  }
  request(work: Work) {
    if (work.kind === 'refresh' && this.waiting.some((w) => w.kind === 'refresh')) return
    this.waiting.push(work)
  }
  start(read: () => { issues: Issue[]; owner: number }) {
    if (this.running) throw Error('Pages busy')
    this.running = this.waiting.shift()
    if (!this.running) return
    const state = this.store.current
    if (this.running.kind === 'release') {
      this.store.current = { ...state, paused: true }
      return this.running
    }
    try {
      if (state.paused !== false) return { kind: 'refresh' as const, files: undefined }
      const { issues, owner } = read()
      return { kind: 'refresh' as const, files: refresh(state, issues, owner) }
    } catch (error) {
      this.running = undefined
      throw error
    }
  }
  finish(verified?: Snapshot) {
    const job = this.running
    if (!job) throw Error('No active deployment')
    this.running = undefined
    if (verified) {
      check(verified)
      if (job.kind !== 'release' || job.buildId !== verified.buildId) throw Error('Wrong release')
      this.store.current = { ...this.store.current, active: verified, paused: false }
      this.request({ kind: 'refresh' })
    }
    // With no verification a release leaves the durable pause in place.
  }
}
