import { throttled } from '../github.mjs'

// The Vercel firewall limits POST requests before this handler runs.
type Inbox = { owner: string; ownerId: number; name: string; id: number }
type Exchange = (request: Request) => Promise<Response>
type Settings = {
  inbox: Inbox
  token: string
  code: string
  origin: string
  enabled: boolean
  signingKey?: string
}
type Attempt = { origin: string; body: string }
type Result = 'sent' | 'invalid' | 'locked' | 'slow' | 'paused' | 'unavailable' | 'uncertain'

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
  timeout: number,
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
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(timeout),
      headers: {
        'User-Agent': 'MyCraft-Feedback',
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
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

// Derive the shared browser pass separately from the GitHub credential.
// Changing the club code invalidates previously issued passes.
async function passFor(cfg: Settings) {
  if (!cfg.signingKey || !cfg.code) return ''
  const bytes = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    bytes.encode(cfg.signingKey),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signature = await crypto.subtle.sign(
    'HMAC',
    key,
    bytes.encode('mycraft-club-v1:' + cfg.code),
  )
  return Array.from(new Uint8Array(signature), (b) => b.toString(16).padStart(2, '0')).join('')
}

export async function submit(
  req: Attempt,
  cfg: Settings,
  send: Exchange,
  timeout = 5000,
): Promise<Result | { result: 'joined'; ticket: string; feedback: boolean }> {
  if (!cfg.code || !cfg.origin) return 'unavailable'
  if (req.origin !== cfg.origin) return 'locked'
  if (new TextEncoder().encode(req.body).length > 4096) return 'invalid'
  let data: unknown
  try {
    data = JSON.parse(req.body)
  } catch {
    return 'invalid'
  }
  // Joining never touches GitHub and works even when submissions are disabled.
  if (record(data) && data.action === 'join') {
    const ticket = await passFor(cfg)
    if (!ticket) return 'unavailable'
    const valid =
      (exact(data, ['action', 'code']) && data.code === cfg.code) ||
      (exact(data, ['action', 'ticket']) && data.ticket === ticket)
    return valid ? { result: 'joined', ticket, feedback: cfg.enabled } : 'locked'
  }
  if (!cfg.enabled) return 'paused'
  if (!record(data)) return 'locked'
  const credential = 'ticket' in data ? 'ticket' : 'code'
  if (credential === 'ticket') {
    if (!data.ticket || data.ticket !== (await passFor(cfg))) return 'locked'
  } else if (data.code !== cfg.code) return 'locked'
  const { category, description, expected } = data
  if (category !== 'idea' && category !== 'bug' && category !== 'change') return 'invalid'
  const keys = [credential, 'category', 'description']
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
    timeout,
  )
}

async function readBody(request: Request) {
  if (!request.body || Number(request.headers.get('content-length')) > 4096) return
  const reader = request.body.getReader()
  const data = new Uint8Array(4096)
  let size = 0
  let expired = false
  const timer = setTimeout(() => {
    expired = true
    void reader.cancel().catch(() => {})
  }, 3000)
  let doneReading = false
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (expired) return
      if (done) {
        doneReading = true
        return new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(0, size))
      }
      if (value.length + size > data.length) return
      data.set(value, size)
      size += value.length
    }
  } finally {
    clearTimeout(timer)
    if (!doneReading) void reader.cancel().catch(() => {})
  }
}

export async function handle(request: Request, cfg: Settings, send: Exchange = fetch) {
  const headers = new Headers({ Vary: 'Origin', 'Cache-Control': 'no-store' })
  const origin = request.headers.get('origin')
  if (!origin || origin !== cfg.origin) return new Response(null, { status: 403, headers })
  headers.set('Access-Control-Allow-Origin', origin)
  if (request.method === 'OPTIONS') {
    headers.set('Access-Control-Allow-Methods', 'POST')
    headers.set('Access-Control-Allow-Headers', 'Content-Type')
    return new Response(null, { status: 204, headers })
  }
  if (request.method !== 'POST') return new Response(null, { status: 405, headers })
  let body
  if (
    request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === 'application/json'
  ) {
    try {
      body = await readBody(request)
    } catch {
      /* Invalid or interrupted body. */
    }
  }
  const result = body === undefined ? 'invalid' : await submit({ origin, body }, cfg, send)
  if (typeof result === 'object') return Response.json(result, { headers })
  const status = {
    sent: 201,
    invalid: 400,
    locked: 403,
    slow: 429,
    paused: 503,
    unavailable: 503,
    uncertain: 502,
  }[result]
  return Response.json({ result }, { status, headers })
}

// Only the public endpoint URL is used in the game build. All other settings
// belong to this separate Vercel project, scoped to Production.
declare const process: { env: Record<string, string | undefined> }
export default {
  fetch(request: Request) {
    const env = process.env
    return handle(request, {
      enabled: env.VERCEL_ENV === 'production' && env.FEEDBACK_ENABLED === 'true',
      origin: 'https://theseventhwave.github.io',
      code: env.FEEDBACK_CLUB_CODE ?? '',
      signingKey: env.VERCEL_ENV === 'production' ? env.CLUB_SIGNING_KEY : undefined,
      token: env.FEEDBACK_TOKEN ?? '',
      inbox: {
        owner: 'theseventhwave',
        ownerId: 108553205,
        name: env.FEEDBACK_REPO ?? '',
        id: Number(env.FEEDBACK_REPO_ID),
      },
    })
  },
}
