import { throttled } from '../../feedback/github.mjs'

// Public MyCraft issues only. The owner ID prevents outside authors editing published cards.
const url =
  'https://api.github.com/repos/theseventhwave/mycraft/issues?state=all&labels=player-visible&per_page=100&sort=updated&direction=desc'
const owner = 108553205
const statuses = ['idea', 'considering', 'planned', 'building', 'released']
const minute = 60_000

type Card = { title: string; summary: string; status: string }
type View =
  { kind: 'board'; cards: Card[]; news: Card[]; more: boolean } | { kind: 'unavailable' | 'slow' }

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// Undefined means malformed API data. Null means an issue without an eligible card.
// Never fall back to GitHub's title, body, author, discussion or links.
function cardFrom(row: unknown) {
  if (
    !record(row) ||
    !record(row.user) ||
    !Number.isSafeInteger(row.user.id) ||
    (row.body !== null && typeof row.body !== 'string') ||
    !Array.isArray(row.labels)
  )
    return
  const labels: string[] = []
  for (const label of row.labels) {
    if (!record(label) || typeof label.name !== 'string') return
    labels.push(label.name)
  }
  if (
    'pull_request' in row ||
    row.user.id !== owner ||
    !labels.includes('player-visible') ||
    row.body === null
  )
    return null
  const status = labels.filter((name) => statuses.includes(name))
  if (status.length !== 1) return null
  const parts = row.body.split('<!-- player-card -->')
  if (parts.length !== 3) return null
  const line = parts[1].trim()
  const fields = line.split('|')
  if (fields.length !== 2 || /[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(line)) return null
  const [title, summary] = fields.map((field) => field.trim())
  if (!title || !summary || Array.from(title).length > 60 || Array.from(summary).length > 180)
    return null
  const card = { title, summary, status: status[0] }
  const closed =
    card.status === 'released' && row.state === 'closed' && typeof row.closed_at === 'string'
      ? Date.parse(row.closed_at)
      : NaN
  return { card, closed }
}

export function board(data: unknown, more = false): View {
  if (!Array.isArray(data) || data.length > 100) return { kind: 'unavailable' }
  const cards: Card[] = []
  const news: { card: Card; closed: number }[] = []
  let malformed = false
  for (const row of data) {
    const item = cardFrom(row)
    if (item === undefined) malformed = true
    if (!item) continue
    if (Number.isFinite(item.closed)) news.push(item)
    else if (item.card.status !== 'released') cards.push(item.card)
  }
  if (malformed && !cards.length && !news.length) return { kind: 'unavailable' }
  news.sort((a, b) => b.closed - a.closed)
  return { kind: 'board', cards, news: news.slice(0, 5).map((item) => item.card), more }
}

// One short-lived in-memory result per tab. The menu tabs share an in-flight
// request. No background timer, persistent copy of issues, or stale fallback.
export class BoardReader {
  private current?: View
  private pending?: Promise<View>
  private until = 0

  open(send: (request: Request) => Promise<Response>, now: () => number = Date.now): Promise<View> {
    if (this.pending) return this.pending
    if (this.current && now() < this.until) return Promise.resolve(this.current)
    this.pending = this.read(send, now).then((result) => {
      this.current = result
      this.pending = undefined
      return result
    })
    return this.pending
  }

  private async read(
    send: (request: Request) => Promise<Response>,
    now: () => number,
  ): Promise<View> {
    try {
      const response = await send(
        new Request(url, {
          credentials: 'omit',
          redirect: 'error',
          referrerPolicy: 'no-referrer',
          cache: 'no-store',
          signal: AbortSignal.timeout(8000),
        }),
      )
      const h = response.headers
      if (throttled(response)) {
        const retry = Number(h.get('retry-after')) * 1000
        const reset =
          h.get('x-ratelimit-remaining') === '0' ? Number(h.get('x-ratelimit-reset')) * 1000 : 0
        const time = now()
        this.until = Math.max(
          time + minute,
          Number.isFinite(retry) ? time + retry : 0,
          Number.isFinite(reset) ? reset : 0,
        )
        return { kind: 'slow' }
      }
      if (response.status === 200) {
        const result = board(await response.json(), (h.get('link') ?? '').includes('rel="next"'))
        if (result.kind === 'board') {
          this.until = now() + 10 * minute
          return result
        }
      }
    } catch {
      // A failed fetch or JSON decode must leave the menu usable.
    }
    this.until = now() + minute
    return { kind: 'unavailable' }
  }
}
