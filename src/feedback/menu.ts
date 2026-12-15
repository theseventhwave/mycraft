import { icons } from '../art.ts'
import { CRYSTAL, DAISY, GRASS, BRICK, PLANK } from '../blocks.ts'
import { endpoint, clubTicket, feedbackEnabled as enabled, pauseFeedback } from '../club.ts'
import { BoardReader } from './board.ts'
import { Composer, postFeedback, type Category, type Result } from './composer.ts'
import './menu.css'

const board = new BoardReader()
let session: Composer | undefined
const stages: Record<string, [string, number]> = {
  idea: ['New idea', DAISY],
  considering: ['Considering', GRASS],
  planned: ['Planned', PLANK],
  building: ['Building', BRICK],
  released: ['Ready to play', CRYSTAL],
}
const categories = {
  idea: 'I have an idea',
  bug: 'Something is broken',
  change: 'Something could be better',
}
const messages: Record<Result, string> = {
  locked:
    'If you entered the new code in another tab, try Send again. Still stuck? Save your world, then reload this same tab and enter the new club code. Don’t close the tab.',
  paused: '',
  invalid: 'Check your message. Use short, plain text.',
  slow: 'Please wait a little before trying again.',
  unavailable: 'Your message wasn’t sent. Please try again later.',
  uncertain: 'We couldn’t tell if it arrived. Sending again might make a copy.',
  sent: 'Thanks! An adult will read your message. Some ideas may show up on the board.',
}
const privacy = 'An adult will read this. Leave out your name, school and contact details.'
const storageWarning = 'Draft storage isn’t working. Changes may be lost and old drafts may return.'
let lastResult: Result | undefined
let pendingSend: Promise<unknown> | undefined

function pauseNotice(composer: Composer) {
  if (enabled) return ''
  const copy = composer.storageFailed ? 'Copy your message first. ' : ''
  return (
    'Sending is paused. ' + copy + 'When sending resumes, save your world and reload this same tab.'
  )
}

// Reopen from current tab storage after a history navigation. A cached
// document must retain neither a filled form nor a live send callback.
export function hideFeedback() {
  document.querySelector('.panel.feedback')?.replaceChildren()
  session?.detach()
  session = undefined
  lastResult = undefined
  pendingSend = undefined
}

function deliveryNotice(composer: Composer) {
  if (composer.busy) return ''
  let message = lastResult ? messages[lastResult] : ''
  if (lastResult === 'locked' && composer.storageFailed)
    message = 'Copy your message first. ' + message
  if (composer.possible) {
    if (!lastResult || lastResult === 'uncertain') return messages.uncertain
    const hint = !message || lastResult === 'unavailable' ? '' : ' ' + message
    return (
      'This try failed.' +
      hint +
      ' An earlier message may have arrived. Sending again might make a copy.'
    )
  }
  return lastResult === 'sent' ? 'Sent for review' : message
}

export function feedbackMenu(root: HTMLElement, exit: () => void) {
  const composer = (session ??= new Composer(() => sessionStorage))
  root.classList.add('feedback')
  // A save conflict can replace the menu during a request. Refresh only a
  // currently open board, never the old form or a different game screen.
  const get = <T extends HTMLElement = HTMLButtonElement>(selector: string) =>
    root.querySelector<T>(selector)!
  function page(title: string, html: string, back: () => void) {
    root.innerHTML = '<h1 tabindex="-1"></h1><div class="stack">' + html + '</div>'
    get('h1').textContent = title
    get('#back').onclick = back
    root.scrollTop = 0
    get('h1').focus({ preventScroll: true })
  }

  function browse() {
    page(
      'Ideas & Feedback',
      `
      <div role="status" id="notice" hidden></div>
      <button class="primary" id="write"></button>
      <div class="row" id="boards">
        <button id="news">What’s new</button><button id="ideas">Ideas</button>
      </div>
      <div id="cards" tabindex="0" role="region" aria-live="polite"></div>
      <button id="back">Back</button>`,
      exit,
    )
    const write = get('#write')
    write.onclick = edit
    const updateBoard = () => {
      if (!write.isConnected) return
      const draft = composer.draft.description || composer.draft.expected
      write.disabled = composer.busy || (!enabled && !draft)
      write.textContent = composer.busy
        ? 'Sending…'
        : draft
          ? 'Continue draft'
          : enabled
            ? 'Share feedback'
            : 'Sending is off'
      const note = get('#notice')
      note.textContent = [
        deliveryNotice(composer),
        composer.storageFailed ? storageWarning : '',
        draft ? pauseNotice(composer) : '',
      ]
        .filter(Boolean)
        .join(' ')
      note.hidden = !note.textContent
    }
    updateBoard()
    pendingSend?.then(updateBoard)
    const ideas = get('#ideas'),
      news = get('#news'),
      cards = get('#cards')
    async function show(recent: boolean) {
      ideas.setAttribute('aria-pressed', String(!recent))
      news.setAttribute('aria-pressed', String(recent))
      cards.setAttribute('aria-labelledby', recent ? 'news' : 'ideas')
      cards.textContent = 'Loading…'
      const result = await board.open(fetch)
      if (!cards.isConnected || news.getAttribute('aria-pressed') !== String(recent)) return
      if (result.kind !== 'board') {
        cards.textContent =
          result.kind === 'slow'
            ? 'The board is busy. Please check back later.'
            : 'The board is unavailable right now.'
        return
      }
      cards.replaceChildren()
      cards.scrollTop = 0
      const list = recent ? result.news : result.cards
      if (!list.length) {
        cards.innerHTML = '<img alt=""><h2></h2><p></p>'
        get<HTMLImageElement>('#cards img').src = icons[recent ? CRYSTAL : DAISY]
        get('#cards h2').textContent = recent ? 'No updates yet' : 'No ideas here yet'
        get('#cards p').textContent = recent
          ? 'Check here for new things to try.'
          : 'Ideas picked by the team will appear here.'
      }
      for (const card of list) {
        const article = document.createElement('article')
        article.innerHTML = '<img alt=""><div><span></span><h2></h2><p></p></div>'
        const [label, icon] = stages[card.status]
        article.querySelector('img')!.src = icons[icon]
        article.querySelector('span')!.textContent = label
        article.querySelector('h2')!.textContent = card.title
        article.querySelector('p')!.textContent = card.summary
        cards.append(article)
      }
      if (result.more && !recent) cards.append('Showing recent ideas.')
    }
    ideas.onclick = () => show(false)
    news.onclick = () => show(true)
    void show(true)
  }
  function discard() {
    composer.discard()
    lastResult = undefined
    browse()
  }

  function edit() {
    page(
      'Share feedback',
      `
      <p>${privacy}</p>
      <label>Message type<select id="category">${Object.entries(categories)
        .map(([key, title]) => '<option value="' + key + '">' + title + '</option>')
        .join('')}</select></label>
      <label><small id="count"></small><span id="prompt"></span>
        <textarea maxlength="400" rows="4" id="description" autocomplete="off"></textarea></label>
      <label id="expect"><small id="countExpected"></small>What did you expect?
        <textarea maxlength="200" rows="2" id="expected" autocomplete="off"></textarea></label>
      <p id="storage"></p>
      <button class="primary" id="check">Check message</button>
      <div class="row"><button id="back">Back</button><button id="discard">Discard</button></div>`,
      browse,
    )
    const category = get<HTMLSelectElement>('#category')
    const text = get<HTMLTextAreaElement>('#description'),
      expected = get<HTMLTextAreaElement>('#expected')
    category.value = composer.draft.category
    text.value = composer.draft.description
    expected.value = composer.draft.expected
    function update() {
      const bug = category.value === 'bug'
      get('#prompt').textContent = bug
        ? 'What happened?'
        : category.value === 'idea'
          ? 'What would you add?'
          : 'What could be better?'
      get('#expect').hidden = !bug
      get('#count').textContent = text.value.length + ' / 400'
      get('#countExpected').textContent = expected.value.length + ' / 200'
      get('#check').disabled = !enabled || !text.value.trim() || (bug && !expected.value.trim())
      get('#storage').textContent = [
        composer.storageFailed ? storageWarning : 'Use Discard before sharing this device.',
        pauseNotice(composer),
      ]
        .filter(Boolean)
        .join(' ')
    }
    for (const field of [category, text, expected])
      field.oninput = () => {
        composer.edit({
          category: category.value as Category,
          description: text.value,
          expected: expected.value,
        })
        lastResult = undefined
        update()
      }
    update()
    get('#check').onclick = check
    get('#discard').onclick = discard
  }

  function check() {
    page(
      'Check message',
      `
      <div class="preview" tabindex="0" role="region" aria-label="Message preview"><h2></h2><p></p></div>
      <p>${privacy} Use Discard before sharing this device.</p>
      <p id="reply" role="status"></p>
      <p id="warning" role="status"></p>
      <button class="primary" id="send">Send</button>
      <div class="row"><button id="back">Edit</button><button id="discard">Discard</button></div>`,
      edit,
    )
    const d = composer.draft
    get('h2').textContent = categories[d.category]
    get('.preview p').textContent =
      d.description + (d.category === 'bug' ? '\n\nI expected\n' + d.expected : '')
    const send = get('#send')
    function update() {
      send.textContent = composer.busy ? 'Sending…' : composer.possible ? 'Send again' : 'Send'
      send.disabled = composer.busy || !enabled || !clubTicket()
      const notice = [deliveryNotice(composer), pauseNotice(composer)].filter(Boolean).join(' ')
      get('#reply').textContent = composer.possible ? '' : notice
      get('#warning').textContent = [
        composer.possible ? notice : '',
        composer.storageFailed ? storageWarning : '',
      ]
        .filter(Boolean)
        .join(' ')
      get('#back').textContent = composer.busy ? 'Back' : 'Edit'
      get('#back').onclick = composer.busy ? browse : edit
      get('#discard').disabled = composer.busy
    }
    get('#discard').onclick = discard
    send.onclick = async () => {
      if (composer.busy || !enabled) return
      lastResult = undefined
      const pending = composer.press((draft) => postFeedback(endpoint, draft, clubTicket()))
      update()
      pendingSend = pending
      const result = await pending
      if (pending !== pendingSend) return
      pendingSend = undefined
      if (result === 'ignored') {
        session = undefined
        if (send.isConnected) feedbackMenu(root, exit)
        return
      }
      if (result === 'paused') pauseFeedback()
      lastResult = result
      // The player may have left, or a save conflict may have taken over.
      if (!send.isConnected) return
      if (result === 'sent') {
        page(
          'Sent for review',
          '<p>' + messages.sent + '</p><button id="back" class="primary">Done</button>',
          browse,
        )
      } else update()
    }
    update()
  }
  browse()
}
