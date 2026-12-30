// The hero's conversation. As drawn it is a form: the assistant's line, a
// box and a button that posts the words to be built. Here the words stay on
// the page: they are shown as the visitor's, sent, and the conversation with
// the assistant that builds them opens in the same place, the one its person
// has in their account (a frame of the platform's, which holds its own
// sign-in). Somebody new signs in on a form the assistant shows in the
// conversation, which keeps what is built as theirs.
//
// Whatever fails here falls back to what the form does alone: the browser
// posts the words and follows them to the chat.
import { heard, replied, viewing } from '@yaks/extension/frame'

let shown = (el, on = true) => el && (el.hidden = !on)

/** A form's fields as a script sends them. */
let fields = (form) => new URLSearchParams(new FormData(form))

/** Where the app `app` of the space a panel's address names is live. */
export let appAt = (panel, app, host = location.hostname) => {
  let space = new URL(panel).searchParams.get('home')
  return /^[a-z0-9-]+$/.test(app) && space
    ? `https://${space}.${host}/${app}/`
    : null
}

export let talk = (root) => {
  let at = root.querySelector('[data-home-talk]')
  let form = at?.querySelector('form.Home_Ask')
  let box = form?.querySelector('[name=say]')
  if (!form || !box) return
  let doc = root.ownerDocument
  let says = at.querySelector('.Home_TalkLine')
  let now = at.querySelector('[data-talk-now]')
  let refused = at.querySelector('[data-talk-refused]')
  let made = at.querySelector('[data-talk-app]')
  let mine = doc.createElement('p')
  mine.className = 'Chat_Bubble Chat_Bubble-you Home_TalkMine'

  // What the browser would have done with the form.
  let plain = () => HTMLFormElement.prototype.submit.call(form)

  // The conversation, framed where the box was.
  let open = ({ chat, panel }) => {
    let frame = doc.createElement('iframe')
    frame.className = 'Home_TalkFrame'
    frame.title = at.querySelector('.Home_TalkName')?.textContent ?? ''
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
      } else if (asked.type == 'call' && asked.call) {
        tell(replied({
          id: asked.call.id,
          error: 'This page has no screen to read.',
        }))
      } else if (asked.type == 'signed') {
        // Signed in on the conversation's form: the page is a person's now.
        doc.documentElement.dataset.signed = ''
      } else if (asked.type == 'renew' || asked.type == 'restore') reload()
      else if (['signin', 'problem', 'full'].includes(asked.type)) {
        location.assign(chat)
      } else if (asked.type == 'go') {
        // The app it built is shown here, under the conversation.
        let to = event.data.to
        let live = ['app', 'draft'].includes(to?.kind) &&
          typeof to.app == 'string' && appAt(panel, to.app)
        if (live) return show(live, event.data.chosen === true)
        if (event.data.chosen === true) location.assign(chat)
      }
    })
    let app = null
    let show = (live, chosen) => {
      if (!made) return void globalThis.open(live, '_blank', 'noopener')
      if (app?.src == live && chosen) {
        return app.scrollIntoView({ block: 'nearest' })
      }
      app?.remove()
      app = doc.createElement('iframe')
      app.className = 'Home_TalkFrame Home_TalkApp'
      // The hero already has the assistant; show only the app in its preview.
      app.name = 'preview-live'
      app.title = made.textContent.trim()
      app.src = live
      made.querySelector('a')?.setAttribute('href', live)
      shown(made)
      made.after(app)
      // The conversation makes room for what it made, which comes into view
      // unless the person is typing something.
      at.dataset.made = ''
      if (chosen || !doc.activeElement?.matches('input, textarea, iframe')) {
        app.scrollIntoView({ block: 'nearest' })
      }
    }
    form.after(frame)
    reload()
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
