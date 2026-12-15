export type Category = 'idea' | 'bug' | 'change'
export type Draft = { category: Category; description: string; expected: string }
export type Result = 'sent' | 'invalid' | 'locked' | 'slow' | 'paused' | 'unavailable' | 'uncertain'
const key = 'mycraft.feedback.v1'
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const blank = (): Draft => ({ category: 'idea', description: '', expected: '' })

export class Composer {
  draft = blank()
  possible = false
  busy = false
  storageFailed = false
  private store?: Store
  private snapshot: string | null = null
  constructor(storage?: () => Store) {
    if (!storage) return
    try {
      this.store = storage()
      const text = this.store.getItem(key)
      this.snapshot = text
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
  // A page in the browser history can outlive a draft in this tab. Drop
  // the in-memory revision so its pending receipt can no longer write.
  detach() {
    this.draft = blank()
    this.snapshot = null
    this.store = undefined
  }
  private save() {
    if (!this.store) return true
    try {
      // A new draft can have exactly the same text as a discarded one.
      if (this.store.getItem(key) !== this.snapshot) return false
      const { description, expected } = this.draft
      const next =
        description || expected || this.possible
          ? JSON.stringify({
              ...this.draft,
              possible: this.possible,
              revision: crypto.randomUUID(),
            })
          : null
      if (next === null) this.store.removeItem(key)
      else this.store.setItem(key, next)
      this.snapshot = next
      this.storageFailed = false
    } catch {
      this.storageFailed = true
      // On a failed write only remove a copy that still belongs to us.
      try {
        if (this.snapshot !== null && this.store.getItem(key) === this.snapshot) {
          this.store.removeItem(key)
          this.snapshot = null
        }
      } catch {
        /* Storage denied. */
      }
    }
    return true
  }
  edit(draft: Draft) {
    this.draft = { ...draft }
    // Editing (including undo) cannot settle an earlier delivery.
    this.save()
  }
  discard() {
    this.possible = false
    this.edit(blank())
  }
  async press(send: (draft: Draft) => Promise<Result>) {
    const revision = this.draft
    if (this.busy || !revision.description.trim()) return 'ignored'
    const earlier = this.possible
    this.possible = true
    if (!this.save()) {
      this.possible = earlier
      return 'ignored'
    }
    this.busy = true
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
  ticket: string,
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
          ticket,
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
      (response.status === 503 && (result === 'unavailable' || result === 'paused'))
    )
      return result
  } catch {
    /* No readable receipt. */
  }
  return 'uncertain'
}
