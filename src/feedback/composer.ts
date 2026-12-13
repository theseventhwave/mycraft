export type Category = 'idea' | 'bug' | 'change'
export type Draft = { category: Category; description: string; expected: string }
export type Result = 'sent' | 'invalid' | 'locked' | 'slow' | 'unavailable' | 'uncertain'
const key = 'mycraft.feedback.v1'
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const blank = (): Draft => ({ category: 'idea', description: '', expected: '' })

export class Composer {
  draft = blank()
  possible = false
  busy = false
  storageFailed = false
  private store?: Store
  constructor(storage?: () => Store) {
    if (!storage) return
    try {
      this.store = storage()
      const text = this.store.getItem(key)
      if (!text) return
      const { category, description, expected, possible } = JSON.parse(text)
      if (
        (category === 'idea' || category === 'bug' || category === 'change') &&
        typeof description === 'string' &&
        description.length <= 400 &&
        typeof expected === 'string' &&
        expected.length <= 200 &&
        typeof possible === 'boolean'
      ) {
        this.draft = { category, description, expected }
        this.possible = possible
      } else this.discard()
    } catch {
      this.storageFailed = true
    }
  }
  private save() {
    if (!this.store) return
    try {
      const { description, expected } = this.draft
      if (!description && !expected) this.store.removeItem(key)
      else this.store.setItem(key, JSON.stringify({ ...this.draft, possible: this.possible }))
      this.storageFailed = false
    } catch {
      this.storageFailed = true
      // Avoid restoring an older version after a failed update.
      try {
        this.store.removeItem(key)
      } catch {
        /* Storage denied. */
      }
    }
  }
  edit(draft: Draft) {
    this.draft = { ...draft }
    this.possible = false
    this.save()
  }
  discard() {
    this.edit(blank())
  }
  async press(send: (draft: Draft) => Promise<Result>) {
    const revision = this.draft
    if (this.busy || !revision.description.trim()) return 'ignored'
    this.busy = true
    const earlier = this.possible
    this.possible = true
    this.save()
    let result: Result = 'uncertain'
    try {
      result = await send(revision)
    } catch {
      // The server may have accepted the message before the connection failed.
    } finally {
      this.busy = false
    }
    if (this.draft === revision) {
      if (result === 'sent') this.discard()
      else {
        this.possible = earlier || result === 'uncertain'
        this.save()
      }
    }
    return result
  }
}

export async function postFeedback(
  url: string,
  draft: Draft,
  code: string,
  send: typeof fetch = fetch,
  timeout = 16000,
): Promise<Result> {
  const { category, description, expected } = draft
  try {
    const response = await send(
      new Request(url, {
        method: 'POST',
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(timeout),
        body: JSON.stringify({
          category,
          description,
          code,
          expected: category === 'bug' ? expected : undefined,
        }),
      }),
    )
    if (response.status === 429) return 'slow'
    const { result } = await response.json()
    if (response.status === 201 && result === 'sent') return result
    if (
      (response.status === 403 && result === 'locked') ||
      (response.status === 400 && result === 'invalid') ||
      (response.status === 503 && result === 'unavailable')
    )
      return result
  } catch {
    /* No readable receipt. */
  }
  return 'uncertain'
}
