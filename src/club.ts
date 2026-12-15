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
  async function check(credentials: { code: string } | { ticket: string }) {
    if (button.disabled) return
    const previous = 'ticket' in credentials ? credentials.ticket : savedPass()
    observed = previous
    input.disabled = button.disabled = true
    message.textContent = 'Checking club access…'
    try {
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
      if (response.status === 429) {
        message.textContent = 'Too many tries. Wait a minute and try again.'
      } else {
        const data = await response.json()
        if (
          response.status === 200 &&
          data.result === 'joined' &&
          typeof data.ticket === 'string' &&
          passPattern.test(data.ticket)
        ) {
          feedbackEnabled = data.feedback === true
          ticket = data.ticket
          // A slow response must not replace another tab's newer pass.
          if ('code' in credentials) replacePass(previous, ticket)
          clear()
          waiting.abort()
          message.textContent = 'Opening MyCraft…'
          start()
          return
        }
        if (response.status !== 403 || data.result !== 'locked') throw Error()
        if ('ticket' in credentials) replacePass(credentials.ticket, '')
        message.textContent =
          'ticket' in credentials
            ? 'Please enter the current club code.'
            : 'That code didn’t work. Try again.'
      }
    } catch {
      message.textContent =
        'ticket' in credentials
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
