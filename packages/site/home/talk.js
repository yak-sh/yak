// The hero's conversation. As drawn it is a form: the assistant's line, a
// box and a button that posts the words to be built. Here the words stay on
// the page: they are shown as the visitor's, sent, and the conversation with
// the assistant that builds them opens in the same place, the one its person
// has in their account (a frame of the platform's, which holds its own
// sign-in). Under it somebody new is asked for their email, which keeps what
// is built as theirs, and the sign-in's own forms are answered there too.
//
// Whatever fails here falls back to what the form does alone: the browser
// posts the words and follows them to the chat.
import { heard, replied, viewing } from '@yaks/extension/frame'

let shown = (el, on = true) => el && (el.hidden = !on)

/** A form's fields as a script sends them. */
let fields = (form) => new URLSearchParams(new FormData(form))

/** The sign-in's words in a page it answered, or null once it sent the
 * browser on: signed in. */
export let door = (html, at, doc = document) => {
  if (new URL(at).pathname.split('/')[1] != 'login') return null
  let words = new DOMParser().parseFromString(html, 'text/html')
    .querySelector('.Door_Words')
  return words && doc.importNode(words, true)
}

export let talk = (root) => {
  let at = root.querySelector('[data-home-talk]')
  let form = at?.querySelector('form.Home_Ask')
  let box = form?.querySelector('[name=say]')
  if (!form || !box) return
  let doc = root.ownerDocument
  let says = at.querySelector('.Home_TalkSays')
  let now = at.querySelector('[data-talk-now]')
  let keep = at.querySelector('[data-talk-keep]')
  let kept = at.querySelector('[data-talk-kept]')
  let refused = at.querySelector('[data-talk-refused]')
  let mine = doc.createElement('p')
  mine.className = 'Chat_Bubble Chat_Bubble-you Home_TalkMine'

  // What the browser would have done with the form.
  let plain = () => HTMLFormElement.prototype.submit.call(form)

  // The conversation, framed where the box was.
  let open = ({ chat, panel, newcomer }) => {
    let frame = doc.createElement('iframe')
    frame.className = 'Home_TalkFrame'
    frame.title = says?.textContent ?? ''
    frame.referrerPolicy = 'no-referrer'
    frame.setAttribute(
      'sandbox',
      'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox',
    )
    frame.hidden = true
    let tell = (message) =>
      frame.contentWindow?.postMessage(message, location.origin)
    let reload = () => (frame.src = panel)
    // A frame that never says it is drawn: the whole chat, at its address.
    let late = setTimeout(() => location.assign(chat), 20_000)
    addEventListener('message', (event) => {
      if (
        event.source != frame.contentWindow || event.origin != location.origin
      ) return
      let asked = heard(event.data)
      if (!asked) return
      clearTimeout(late)
      if (asked.type == 'ready') {
        for (let el of [says, mine, now, form]) shown(el, false)
        shown(frame)
        at.dataset.talking = ''
        tell(viewing(null))
        if (newcomer && kept?.hidden) shown(keep)
      } else if (asked.type == 'call' && asked.call) {
        tell(replied({
          id: asked.call.id,
          error: 'This page has no screen to read.',
        }))
      } else if (asked.type == 'renew' || asked.type == 'restore') reload()
      else if (['signin', 'problem', 'full'].includes(asked.type)) {
        location.assign(chat)
      } else if (asked.type == 'go') {
        // The app it built opens beside the whole conversation.
        let app = event.data.to?.app
        if (event.data.chosen !== true || typeof app != 'string') return
        let to = new URL(chat)
        to.searchParams.set('app', app)
        globalThis.open(to.href, '_blank', 'noopener')
      }
    })
    // above the email row, so the conversation stays where the box was
    form.after(frame)
    reload()
    if (keep) keeping(chat, reload)
  }

  // Their email, and then the sign-in's own forms, each sent from here and
  // answered here, until the sign-in sends the browser on.
  let keeping = (chat, reload) => {
    keep.querySelector('[name=return]')?.setAttribute('value', chat)
    let words = null
    let send = async (asking) => {
      let button = asking.querySelector('[type=submit]')
      if (button) button.disabled = true
      try {
        let answer = await fetch(asking.action, {
          method: 'POST',
          body: fields(asking),
          headers: { accept: 'text/html' },
        })
        let next = door(await answer.text(), answer.url, doc)
        words?.remove()
        words = next
        shown(keep, false)
        if (next) {
          next.classList.add('Home_TalkDoor')
          next.dataset.private = ''
          kept.before(next)
          next.querySelector('input:not([type=hidden])')?.focus()
          return
        }
        if (!answer.ok) throw new Error(`Sign-in answered ${answer.status}`)
        shown(kept)
        doc.documentElement.dataset.signed = ''
        // The frame's ticket was the newcomer's browser's: a new one.
        reload()
      } catch (error) {
        globalThis.reportError?.(error)
        HTMLFormElement.prototype.submit.call(asking)
      }
    }
    at.addEventListener('submit', (e) => {
      let asking = e.target
      if (asking != keep && !words?.contains(asking)) return
      e.preventDefault()
      send(asking)
    })
  }

  let sending = false
  form.addEventListener('submit', async (e) => {
    // nothing to build: the yak answers (yak.js)
    if (e.defaultPrevented) return
    e.preventDefault()
    if (sending) return
    sending = true
    let body = fields(form)
    mine.textContent = box.value.trim()
    form.before(mine)
    shown(form, false)
    shown(refused, false)
    shown(now)
    let answer
    try {
      answer = await fetch(form.action, {
        method: 'POST',
        body,
        headers: { accept: 'application/json' },
      })
    } catch {
      return plain()
    }
    let json = (answer.headers.get('content-type') ?? '').includes('json')
    // An answer that followed the words to their chat: they are sent already.
    if (!json) return answer.ok ? location.assign(answer.url) : plain()
    let said = await answer.json().catch(() => null)
    if (answer.ok && said?.panel && said.chat) return open(said)
    // Refused: the words are theirs again, with why.
    sending = false
    mine.remove()
    shown(now, false)
    shown(form)
    if (refused) {
      refused.textContent = said?.error?.message ?? refused.textContent
      shown(refused)
    }
  })
}
