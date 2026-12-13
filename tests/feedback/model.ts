import { throttled } from './github.ts'

// Offline dry run for #19. All transport, credentials and firewall results are test doubles.
type Inbox = { owner: string; ownerId: number; name: string; id: number }
type Exchange = (request: Request) => Promise<Response>
type Settings = { inbox: Inbox; token: string; code: string; origin: string; enabled: boolean }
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

// Check both requests before transport. Neither caller input nor a Location
// header may choose a new destination for the credential or submission.
async function deliver(
  cfg: Settings,
  send: Exchange,
  title: string,
  body: string,
): Promise<Result> {
  const { inbox, token } = cfg
  if (
    !token ||
    !Number.isSafeInteger(inbox.id) ||
    inbox.id <= 0 ||
    !Number.isSafeInteger(inbox.ownerId) ||
    inbox.ownerId <= 0 ||
    !inbox.owner ||
    !inbox.name ||
    !/^[A-Za-z0-9-]+$/.test(inbox.owner) ||
    !/^[A-Za-z0-9_.-]+$/.test(inbox.name) ||
    /^\.+$/.test(inbox.name)
  )
    return 'unavailable'
  const url = 'https://api.github.com/repos/' + inbox.owner + '/' + inbox.name
  const request = (write: boolean) =>
    new Request(write ? url + '/issues' : url, {
      method: write ? 'POST' : 'GET',
      redirect: 'error',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: write ? JSON.stringify({ title, body }) : undefined,
    })
  let attempted = false
  try {
    const read = await send(request(false))
    if (throttled(read)) return 'slow'
    if (read.status !== 200) return 'unavailable'
    const repo: unknown = await read.json()
    if (
      !record(repo) ||
      repo.id !== inbox.id ||
      !record(repo.owner) ||
      repo.owner.id !== inbox.ownerId ||
      repo.full_name !== inbox.owner + '/' + inbox.name ||
      repo.private !== true ||
      repo.visibility !== 'private' ||
      repo.archived !== false ||
      repo.has_issues !== true
    )
      return 'unavailable'
    const post = request(true)
    attempted = true
    const write = await send(post)
    // A definite rejection needs no duplicate warning. Never reflect a
    // provider's error body or automatically repeat a write.
    if (throttled(write)) return 'slow'
    if ([400, 401, 403, 404, 410, 413, 415, 422].includes(write.status)) return 'unavailable'
    if (write.status !== 201) return 'uncertain'
    const receipt: unknown = await write.json()
    return record(receipt) &&
      typeof receipt.number === 'number' &&
      Number.isSafeInteger(receipt.number) &&
      receipt.number > 0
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
    cfg,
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
