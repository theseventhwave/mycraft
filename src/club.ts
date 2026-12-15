import { logo } from './logo.ts'

const url = import.meta.env.VITE_FEEDBACK_URL ?? ''
const local = ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)
export const endpoint =
  /^https:\/\/[a-z0-9.-]+\/api\/feedback$/.test(url) ||
  (local && import.meta.env.DEV && /^http:\/\/127\.0\.0\.1:\d+\/api\/feedback$/.test(url))
    ? url
    : ''
const key = 'mycraft.club.v1'
const passPattern = /^[a-f0-9]{64}$/
let ticket = ''
let failedReplacement = ''
export let feedbackEnabled = false

function savedPass() {
  try {
    const value = localStorage.getItem(key)
    return value && passPattern.test(value) ? value : ''
  } catch {
    return ''
  }
}

export function clubTicket() {
  // Another tab may have joined since this game started. The server
  // validates the pass on Send, even when it came from shared storage.
  const saved = savedPass()
  return saved && saved !== failedReplacement ? saved : ticket
}

function replacePass(previous: string, value: string) {
  try {
    if (savedPass() !== previous) return
    if (value) localStorage.setItem(key, value)
    else localStorage.removeItem(key)
  } catch {
    // A read-only store may still contain a rejected pass.
    if (value) failedReplacement = previous
  }
}

export function pauseFeedback() {
  feedbackEnabled = false
}

type Credentials = { code: string } | { ticket: string }
const rateLimited = new Error('Rate limited')

// Only a definite rejection returns null. Outages leave saved passes alone.
async function join(credentials: Credentials) {
  const response = await fetch(
    new Request(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'join', ...credentials }),
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    }),
  )
  if (response.status === 429) throw rateLimited
  const data = await response.json()
  if (response.status === 403 && data.result === 'locked') return null
  if (
    response.status !== 200 ||
    data.result !== 'joined' ||
    typeof data.ticket !== 'string' ||
    !passPattern.test(data.ticket)
  )
    throw Error()
  return { ticket: data.ticket as string, feedback: data.feedback === true }
}

export function enterClub(start: () => void) {
  // Only a standalone loopback checkout can run without a service.
  if (local && !url) return start()
  const screen = document.querySelector<HTMLElement>('#screen')!
  screen.className = 'club'
  screen.innerHTML = `<section class="panel">
    <img class="club-logo" alt="MyCraft">
    <form class="stack" autocomplete="off">
      <label>Club code<input type="password" id="club" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="128" required></label>
      <p role="status">This browser will remember your access.</p>
      <button class="primary" id="enter">Enter MyCraft</button>
    </form>
  </section>`
  screen.querySelector('img')!.src = logo()
  const form = screen.querySelector('form')!
  const input = form.querySelector('input')!
  const button = form.querySelector('button')!
  const message = form.querySelector('p')!
  if (!endpoint) {
    message.textContent = 'Club access isn’t set up yet. Please ask a grown-up.'
    input.disabled = button.disabled = true
    return
  }
  const clear = () => {
    input.value = ''
  }
  const waiting = new AbortController()
  const { signal } = waiting
  let observed = ''
  function checkSaved() {
    if (button.disabled) return
    const saved = savedPass()
    if (saved === observed) return
    observed = saved
    if (saved) void check({ ticket: saved })
  }
  window.addEventListener('pagehide', clear, { signal })
  window.addEventListener('pageshow', checkSaved, { signal })
  window.addEventListener('focus', checkSaved, { signal })
  window.addEventListener(
    'storage',
    (event) => {
      if (event.key === key || event.key === null) checkSaved()
    },
    { signal },
  )
  async function check(credentials: Credentials) {
    if (button.disabled) return
    const previous = 'ticket' in credentials ? credentials.ticket : savedPass()
    observed = previous
    input.disabled = button.disabled = true
    message.textContent = 'Checking club access…'
    try {
      let joined = await join(credentials)
      if (joined && 'code' in credentials) {
        const current = savedPass()
        // Two successful joins can straddle a code change. Reply order
        // says nothing about which pass is valid. Only recheck on conflict.
        if (current && current !== previous && current !== joined.ticket) {
          observed = current
          joined = (await join({ ticket: current })) ?? (await join({ ticket: joined.ticket }))
        }
        if (joined && current !== joined.ticket) replacePass(current, joined.ticket)
      }
      if (joined) {
        feedbackEnabled = joined.feedback
        ticket = joined.ticket
        clear()
        waiting.abort()
        message.textContent = 'Opening MyCraft…'
        start()
        return
      }
      if ('ticket' in credentials) replacePass(credentials.ticket, '')
      message.textContent =
        'ticket' in credentials
          ? 'Please enter the current club code.'
          : 'That code didn’t work. Try again.'
    } catch (error) {
      message.textContent =
        error === rateLimited
          ? 'Too many tries. Wait a minute and try again.'
          : 'ticket' in credentials
            ? 'Couldn’t check your saved access. Check your connection and reload.'
            : 'Couldn’t check the code. Check your connection and try again.'
    }
    input.disabled = button.disabled = false
    input.focus()
    input.select()
    // Storage events may have arrived while this request was pending.
    checkSaved()
  }
  form.onsubmit = (e) => {
    e.preventDefault()
    const code = input.value.trim()
    if (code) void check({ code })
    else input.focus()
  }
  checkSaved()
}
