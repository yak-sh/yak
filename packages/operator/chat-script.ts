// The script a conversation's page runs: it mounts the conversation, its box,
// voice and the pane beside it over what the server drew.
import { type Aside as Asided } from '@yaks/session/now'
import { type Who } from '@yaks/platform/caller'
import { type Space } from '@yaks/platform/directory-types'
import { type Asking } from './operator-box.ts'
import { script } from '@yaks/site/document'
import { CANVAS_CHANGED } from './app-canvas-view.ts'
import { iconCount } from './talk-page.ts'
import { chatPath } from '@yaks/platform/routes'
import { BROWSER_ZONE } from '@yaks/dashboard/local-time'
import { WAS } from './operator-approval-card.ts'
import { buildPosition, buildWait } from '@yaks/directory/build-queue'
import { MOVES } from '@yaks/site/mascot'

export type Follows = 'worked' | 'started' | null

// The chat app's script: the box mounted over what the server drew
// (operator-box.ts), its words the person's drafts and where they and Stop
// go, talking instead of typing, and the conversation kept current from its
// row in the tab's page graph (@yaks/operator/operator-talk), each step's
// lines drawn from the entries its frame sends (operator-talk.ts). Its
// modules are imported at their bytes' addresses (`file`), which a browser
// keeps for good, so opening the page again asks for none of them.
export let chatScript = (
  file: (name: string) => string,
  now: Asided,
  at: string,
  who: Who,
  space: Space,
  open: string,
  root: string,
  boxOf: { asking: Asking; place: string } | null,
  follows: Follows,
  standing: string,
  visit: string,
  mentions?: string,
  primary = false,
  counts?: string,
  threaded = false,
  sent = false,
): string =>
  `<script type="module" data-operator-chat="${visit}">
import { follow } from '${file('follow.js')}'
import { frames } from '${file('frames.js')}'
import { actedOf, afterPaint, approvalPress, browserDrafts, confirmedOf, contactConfirm, dates, entryPresses, heed, keepTurn, keptOffline, leaving, long, menus, mountAside, mountAsk, mountConnected, mountTalk, operatorAt, operatorReading, operatorRetry, operatorScreen, operatorStop, pageDrafts, pageGo, pageTalk, pressedOf, readConversation, readingOf, refreshing, rememberChat, rereading, showError, showing, takeEarlyDraft, takeTurn, turnClock, updateAct } from '${
    file('_talk.js')
  }'
import words from '${file('_words.js')}'
import { mountVoice, moveVoice } from '${file('voice.js')}'
// Imports may arrive after a second navigation has already replaced this page,
// and a conversation standing hidden as one of its page's views starts when
// a press first shows it, and runs on while another view shows
// (@yaks/operator/talk-views).
// A view shown in place runs its script again where it has not started yet
// (@yaks/operator/talk-views \`STARTED\`), and a swap may have run it just
// before, so two copies can run over one page: the first to run starts the
// conversation and marks the script, and a later copy finds it marked and
// leaves it be. Two copies mounted over one box each drew it, and React,
// taking it down as the page was left, found its nodes gone.
let mount = document.querySelector('[data-operator-mount="${visit}"]')
let shown = document.querySelector('script[data-operator-chat="${visit}"]:not([hidden] *)')
let started = shown?.hasAttribute('data-started') ? null : shown
if (!shown?.hasAttribute('data-started')) mount?.setAttribute('data-yak-loading-stage', started ? 'started' : 'ran out of sight')
if (started) {
started.setAttribute('data-started', '')
let signal = leaving(document)
let agents = document.querySelector('[data-connected-agents]')
if (agents && ${JSON.stringify(who.person)}) {
  signal.addEventListener('abort', mountConnected(agents, ${
    JSON.stringify(who.person)
  }), { once: true })
}
${
    counts != null
      ? `requestAnimationFrame(() => requestAnimationFrame(async () => {
  if (signal.aborted) return
  try {
    // The conversation opened, or the person's own where none has begun.
    let opened = updateAct({ update: ${
        JSON.stringify(counts)
      } || root, act: 'opened' })
    let got = actedOf((await store.apply([opened], { wait: null })).bundles).counts
    if (signal.aborted) return
    ${iconCount('got.needs')}
    if (offer) offer.dataset.badge = String(Number(offer.dataset.badge) + got.needs)
  } catch (error) {
    if (!signal.aborted) globalThis.reportError?.(error)
  }
}))`
      : ''
  }
let open = ${JSON.stringify(open)}
let root = ${JSON.stringify(root)}
let chats = ${JSON.stringify(chatPath(space.slug, ''))}
menus(document, signal)
let box = document.querySelector('[data-conversation]')
let keepChat = ${
    primary
      ? `rememberChat(box, '${space.eid}', '${who.person}', signal)`
      : '() => {}'
  }
// An id in a line drawn here opens where the person's server says
// (\`mentions\`), as it does in the lines the page came drawn with.
let mentions = ${JSON.stringify(mentions ?? '')}
// The conversation, mounted over what the server drew (operator-talk.ts): it
// stays at the newest line until the person scrolls up to read, when Newest
// shows and takes them back; earlier lines than the page holds are read when
// they ask for them. Where the page keeps a layer over it (the side's
// \`#menu\`, the app's \`#app\` on a phone) is ./follow.js's.
let content = document.getElementById('content')
follow(globalThis, box, content, signal)
// How long the page waits on its door before giving up and asking again, so
// a request the network holds unanswered fails in seconds.
let WAIT = 10_000
// What the page says goes under its box (\`boxed\`, mounted once its drafts are).
let boxed
let failed = (words) => { if (!signal.aborted) boxed?.set({ said: '', error: words }) }
let failure = (words) => (error) => {
  if (signal.aborted) return
  globalThis.reportError?.(error)
  failed(words)
}
let failedSend = 'The message could not be sent. Your draft is kept. Try again.'
// The person's drafts in the Operator's store, held in the tab's page graph
// (@yaks/operator/operator-drafts): heard as each change lands, from this
// page or another, and answered again whenever the page graph's socket opens
// again. They are never read on a timer: what is typed here is kept on the
// device and written whether or not a read answered.
// While its socket cannot reach the store, the page says the draft is kept.
let page = pageDrafts('${space.eid}', '${who.person}')
let store = operatorAt(location.origin + '${at}', signal)
// A page opened by a send is at the send's request, and lends its screen.
let screen = operatorScreen(document, '${at}', ${
    sent ? 'open' : 'undefined'
  }, signal)
let unheard = keptOffline(page.connected, () => boxed, { wait: WAIT })
// A draft sent with the words it holds is spent by the same request that
// takes the words in.
let submission
let turns = turnClock((part) => {
  navigator.sendBeacon?.('${at}?turn-timing=1', JSON.stringify(part))
})
let sentAt = takeTurn(window, '${space.eid}', '${who.person}', open)
if (sentAt != null) turns.resume(open, sentAt)
let draftClient = {
  ...page.store,
  apply: async (bundles) => {
    if (!submission || !bundles.some((row) => row.entity.eid == submission.get('request'))) {
      return page.store.apply(bundles).catch(() => { throw new Error('Your draft could not sync. A recovery copy is kept on this device.') })
    }
    let sent = submission; submission = undefined
    sent.set('draft', JSON.stringify(bundles))
    let response = await fetch('${at}', {
      method: 'POST', body: sent,
      headers: { '${BROWSER_ZONE}': Intl.DateTimeFormat().resolvedOptions().timeZone },
    })
    if (!response.ok) {
      throw new Error('Sending a message failed (' + response.status + ')')
    }
    turns.received(String(sent.get('request')))
    return response.json()
  },
}
let drafts = browserDrafts(draftClient, '${space.eid}:operator', { by: '${who.person}', report: failure('The draft could not sync. A copy is kept on this device.'), line: page.line, writer: crypto.randomUUID() })
signal.addEventListener('abort', unheard, { once: true })
// The box (operator-box.ts), mounted over what the server drew: what is sent
// goes to this page's door, and Stop to its store. It sits over the foot
// of the pane the conversation scrolls in, so the conversation's Newest stands
// above it (\`--transcript-foot\`, @yaks/ui Transcript).
let given = ${script(boxOf)}
let selected = document.querySelector('[data-canvas-view]')?.dataset.canvasView
let selectedApp = selected && JSON.parse(selected).app || undefined
let appQuery = () => selectedApp?.slug ? '&app=' + encodeURIComponent(selectedApp.slug) : ''
if (given && selectedApp?.slug != given.asking.app?.slug) {
  let { pathname, search } = location
  given.asking = { ...given.asking, here: pathname + search, app: selectedApp }
}
let place = given?.place
let askRoot = given && started.closest('[data-talk-view]').querySelector('[data-ask]')
let field = askRoot?.querySelector('[name=say]')
let handed = askRoot && takeEarlyDraft(askRoot, (text) => drafts.restore(place, text), signal)
if (handed) await handed
if (!signal.aborted) {
let selection = field && field == document.activeElement
  ? [field.selectionStart, field.selectionEnd, field.selectionDirection]
  : null
boxed = given && mountAsk({
  root: askRoot,
  ...given,
  drafts,
  onSend: (b, replyTo) => send(b, replyTo),
  onStop: (b) => stop(b),
})
if (selection) field.setSelectionRange(...selection)
let sticky = askRoot?.querySelector('.Talk_Box')
// Written in the next frame, never in the observer's callback: the foot it
// sets can move the box it watches, and the browser reports that loop.
let footing = null
let foot = sticky && window.ResizeObserver && new ResizeObserver(() => {
  footing ??= requestAnimationFrame(() => {
    footing = null
    askRoot.closest('[data-talk-view]')?.style.setProperty('--transcript-foot', sticky.offsetHeight + 'px')
  })
})
foot?.observe(sticky)
signal.addEventListener('abort', () => {
  foot?.disconnect()
  if (footing != null) cancelAnimationFrame(footing)
}, { once: true })
// The conversation is threaded about the app chosen once the press's frame
// has painted the app beside it: drawing it again is most of a press's time,
// and a run of presses threads it once, about the last.
let focusing = false
document.addEventListener(${JSON.stringify(CANVAS_CHANGED)}, (e) => {
  boxed?.about(e.detail)
  selectedApp = e.detail.app
  moveVoice(new URL('${at}?voice=1' + appQuery(), location.href))
  if (focusing) return
  focusing = true
  afterPaint(window, () => {
    focusing = false
    if (!signal.aborted) talk?.focus?.(selectedApp)
  })
}, { signal })
let form = document.querySelector('#ask')
// A read of the conversation that fails is reported and tried again until it
// reads (@yaks/ux/refresh): what the person sees stands meanwhile.
let refresh = refreshing(() => read(), { signal })
// What the store answers one read of the conversation
// (@yaks/operator/operator-reading), or what failed, with its status and what
// the server said, for the tracker.
let talked = async (asked, what, reading = signal) => {
  let got = readingOf(await readConversation(
    '${at}/query?q=' + encodeURIComponent(operatorReading({ space: '${space.eid}', ...asked, app: selectedApp?.slug })), what, reading, { timeout: WAIT },
  ))
  if (!got) throw new Error(what + ' could not be read: the conversation is missing')
  return got
}
mount?.setAttribute('data-yak-loading-stage', 'mounting')
let talk = mountTalk({
  box,
  space: '${space.eid}',
  say: (words) => say(words),
  query: store.query,
  words,
  person: '${who.person}',
  mentions,
  pane: () => content,
  retry: async (request) => {
    await store.apply([operatorRetry(request, { chat: true })])
    await read()
  },
  older: (before, reading) => talked({ open: talk.task(), before }, 'Earlier lines of the conversation', AbortSignal.any([signal, reading])).then((got) => got.read),
  threaded: { ...${
    script({
      root,
      operator: space.operator,
      space: space.slug,
      enabled: threaded,
    })
  }, app: given?.asking.app },
  // A fold's line is read where it was: in the earlier lines it came in, or
  // from where the page's reads start.
  unfold: async ({ line, chat, before }, reading) => {
    let start = selectedApp ? null : talk.from()
    let where = before != null ? { before } : { from: start }
    return (await talked({ open: talk.task(), line, chat, ...where }, 'A fold of line ' + line, AbortSignal.any([signal, reading]))).lines
  },
})
mount?.remove()
// The page can be used from here: its box takes words and its lines follow.
// A load's timings read this mark (@yaks/browser/visit).
if (!performance.getEntriesByName('yak-usable').length) performance.mark('yak-usable')
window[Symbol.for('yaks.open')]?.ready()
let heading = document.querySelector('[data-title]')
// The conversation's title is its view's (@yaks/operator/talk-views), which
// a press showing it again names the page with, and the bar's while it shows.
let titled = (title) => {
  let view = box.closest('[data-talk-view]')
  if (view) {
    let was = JSON.parse(view.dataset.talkView)
    view.dataset.talkView = JSON.stringify({ ...was, title, page: title + was.page.slice(was.title.length) })
  }
  // A helper's title keeps the pip before it.
  let mark = heading.querySelector('[data-mark]')
  if (!view?.hidden) heading.replaceChildren(...mark ? [mark, ' '] : [], title)
}
// The app open beside the chat (T-140509) is drawn again from the page graph
// as the Operator works on it (@yaks/operator/app-canvas-browser), and its
// live preview loaded again when the Operator changes it.
let here = ${JSON.stringify(space.slug)}
let canvas = () => document.querySelector('[data-app]')
frames(globalThis, document, signal)
let ours = (apps = []) => apps.filter((c) => !c.space || c.space == here).map((c) => c.app)
let changing = (o) => {
  let app = canvas(), shown = app?.querySelector('[data-frame=live]')
  if (shown && ours(o.changed).includes(app.dataset.app)) shown.src = shown.getAttribute('src')
}
// Approve or Decline on an approval's card acts in place: the card says what
// came of it at once, and is drawn again as its row now stands.
let WAS = ${JSON.stringify(WAS)}
let APPROVAL = {
  done: 'Approved and done.',
  declined: 'Declined. Nothing was done.',
  failed: 'Approved, but it could not be done.',
  used: 'This was answered already.',
  gone: 'What this was for changed or is gone. Ask again.',
  theirs: 'Only the person it is for can answer this.',
}
document.addEventListener('click', async (event) => {
  let button = event.target.closest?.('[data-approval] [data-act]')
  if (!button) return
  let card = button.closest('[data-approval]')
  let said = card.querySelector('[data-approval-status]')
  let buttons = card.querySelectorAll('[data-act]')
  showError(card)
  for (let b of buttons) b.disabled = true
  said.textContent = button.dataset.act == 'approve' ? 'Approving…' : 'Declining…'
  try {
    let press = approvalPress({ approval: card.dataset.approval, digest: card.dataset.digest, act: button.dataset.act })
    let answer = pressedOf((await store.apply([press], { wait: null })).bundles)
    if (signal.aborted) return
    let refused = answer.state == 'failed' || answer.state == 'forbidden'
    said.textContent = refused
      ? ''
      : (answer.state == 'used' && (answer.said || WAS[answer.was])) || APPROVAL[answer.state] || ''
    if (refused) showError(card, answer.state == 'failed'
      ? 'The approved action could not finish. Ask the Operator to try again.'
      : 'Only the person assigned to the approval can answer.')
    for (let b of buttons) b.hidden = true
  } catch (error) {
    if (signal.aborted) return
    globalThis.reportError?.(error)
    said.textContent = 'Waiting for your answer.'
    showError(card, 'The approval response could not be saved. Try again.')
    for (let b of buttons) b.disabled = false
  }
}, { signal })
document.addEventListener('submit', async (event) => {
  let contact = event.target.closest?.('[data-contact-form]')
  if (!contact) return
  event.preventDefault()
  let said = contact.querySelector('[data-contact-status]')
  showError(contact)
  try {
    let fields = new FormData(contact)
    let write = contactConfirm({ contact: fields.get('contact'), number: fields.get('number'), agreed: fields.get('agreed') == 'yes', code: (fields.get('code') ?? '').trim() })
    let answer = confirmedOf((await store.apply([write], { wait: null })).bundles)
    if (signal.aborted) return
    if (answer.refused) return void showError(contact, answer.refused)
    if (answer.pending) {
      contact.querySelector('[data-contact-code]').hidden = false
      contact.querySelector('[name=code]').focus()
      contact.querySelector('[type=submit]').textContent = 'Confirm number'
      said.textContent = answer.message
      return
    }
    said.textContent = 'Number confirmed. Your Operator can send texts to the confirmed number.'
    contact.querySelector('[type=submit]').disabled = true
  } catch (error) {
    if (signal.aborted) return
    globalThis.reportError?.(error)
    showError(contact, 'The number could not be saved. Try again.')
  }
}, { signal })
// A person may already be typing in search as the conversation opens.
if (!document.activeElement?.matches('input[type=search]')) form?.elements.say.focus()
// An ask another page typed for the person (public/edit.js: \`?say=\`) joins
// what they had typed here, and leaves the address so a reload adds nothing.
let typed = new URL(location.href).searchParams.get('say')
if (form && typed) {
  drafts.ready.then(() => { if (!signal.aborted) drafts.restore(place, typed) })
  let clean = new URL(location.href)
  clean.searchParams.delete('say')
  history.replaceState(history.state, '', clean)
}
if (form && !given.asking.to) {
  mountVoice(form.querySelector('[data-voice]'), {
    at: '${at}?voice=1' + appQuery(),
    page: screen.page,
    worklet: '${file('_operator-mic.js')}',
    style: '${file('_operator-voice.css')}',
  }, signal)
}
let working = () => talk.working()
// The aside (operator-aside.ts), at the top of the pane at the page's right:
// the helpers, each drawn as a frame tells it. The turn under way is said
// under the lines, not here. The bar's button to the pane, where it is not
// in sight, wears a summary of both.
let happening = mountAside(document, ${script(now)})
// Work that will take a while is when the page offers an alert for when it
// is done (alerts-browser.ts \`offer\`), once.
let longSaid = false
let lengthy = () => {
  let now = happening.now()
  if (longSaid || now.self || !long(now, Date.now())) return
  longSaid = true
  document.querySelector('[data-alerts-offer]')?.setAttribute('data-due', '')
  document.dispatchEvent(new Event('yak-long-work'))
}
// A helper's line, in the aside and its summary, and on its own page the pip
// in the bar's title. The conversation draws its row from the step's lines.
let helped = (helper) => {
  let own = helper.session == talk.task()
  happening.helper(helper, own)
  if (!own) show(), lengthy()
}
// Every time on the page is the kit's (\`Time\`), said again in the person's
// clock and zone each second, so a duration counts up, and at once after
// anything is drawn here.
let buildPosition = ${buildPosition.toString()}
let buildWait = ${buildWait.toString()}
let building = () => {
  let now = Date.now()
  for (let slot of box.querySelectorAll('[data-build-at]')) {
    let place = buildPosition({
      at: Number(slot.dataset.buildAt),
      interval: Number(slot.dataset.buildInterval),
    }, now)
    let said = buildWait(place)
    if (slot.textContent != said) slot.textContent = said
  }
}
let datesBeat = setInterval(() => (dates(document), lengthy(), building()), 1000)
// The yak beside the box shows what the Operator is doing, and once the
// conversation rests, what its helpers are (@yaks/session/now \`showing\`,
// over the helpers the aside lists): a pose he holds while it lasts (mascot.ts
// \`MOVES\`), a loop played once as the work ends, and his waiting otherwise
// (idle.js).
let moves = ${JSON.stringify(MOVES)}
let yak = form?.querySelector('[data-idle]')
let talking = 'idle', last = 'idle'
let show = () => {
  let aside = happening.now()
  let now = talking == 'idle' && Object.values(aside.active || {}).some(work => work.length)
    ? 'tool' : showing(talking, aside.helpers)
  if (!yak || now == last) return
  last = now
  let move = moves[now]
  if (move?.pose) return void (yak.dataset.pose = move.pose)
  delete yak.dataset.pose
  if (move) yak.dispatchEvent(new CustomEvent('idle', { detail: move.loop }))
}
let doing = (now = 'idle') => {
  boxed?.set({ busy: working(), session: talk.task() })
  talking = now
  show()
}
let redrawn = () => { doing(talk.doing()); keepChat() }
redrawn()
// A suggested start goes into the draft, ready to finish.
let typing = (text) => {
  drafts.type(place, text)
  boxed.focus(true)
}
document.addEventListener('click', (e) => {
  let start = e.target.closest('[data-say]')
  if (start && boxed) typing(start.dataset.say)
}, { signal })
entryPresses(document, {
  quote: (quote) => boxed?.quote(quote),
  link: (id) => { let link = new URL(location.href ?? '${at}', location.origin); link.hash = 'row-' + id; return link.href },
  archive: async (bundles) => {
    await store.apply(bundles).catch(() => { throw new Error('These entries could not be changed. Try again.') })
    await read()
  },
  failure,
  signal,
})
// Stop, pressed in the box, takes effect on the page at once; the Operator's
// own word follows.
let stop = async (b) => {
  let task = b.entity.eid
  if (!task) return
  let undo = talk.stopped()
  doing('idle')
  happening.turn(null)
  try {
    await store.apply([operatorStop(task)])
    if (signal.aborted) return
    boxed.set({ said: '', error: '' })
  } catch (error) {
    if (signal.aborted) return
    undo()
    redrawn()
    failure('The Operator could not be stopped. Try again.')(error)
  }
}
// The conversation, heard in the tab's page graph while its view shows,
// whose socket says where its person is: whether this tab is in view and
// focused, so their Operator knows to tell them here, notify them, or reach
// them elsewhere (whereabouts.ts). While Updates shows in its place, the tab
// is not on the Operator.
let conversation = pageTalk('${space.eid}', '${who.person}', open == 'new' ? undefined : open, {
  in: box, after: ${JSON.stringify(standing)},
})
// Where the conversation stood when the page last drew it (operator-host.ts
// \`standingAt\`), until a step is heard; its row says where it stands each
// time the page graph's watch of it is answered whole, and the page reads it
// again only when that moved.
let standing = ${JSON.stringify(standing)}
// Keep reading from where this page began, so a growing transcript never
// slides its oldest displayed entries out of the next read.
// Words of theirs the page showed are never taken off it: one a read left
// out stays in its place, and the tracker hears of it, unless a step heard
// during the read came after what it answered, which the next read covers,
// or its entry was removed from the store (operator-remove.ts), which takes
// it off the page too.
let left = async (ids) => {
  let kept = await store.query('.entity.eid=' + ids.join(',')).catch((error) => {
    if (!signal.aborted) globalThis.reportError?.(error)
  })
  if (!kept || signal.aborted) return
  let there = new Set(kept.filter((b) => !b.tombstone).map((b) => b.entity.eid))
  talk.removed(ids.filter((id) => !there.has(id)))
  for (let id of ids) if (there.has(id)) globalThis.reportError?.(new Error('The Operator chat page left out words of the person it had shown: ' + id))
  redrawn()
}
// One read at a time (@yaks/operator/operator-talk \`rereading\`); a step
// heard during one reads once more after it when what the read answered
// predates the line the step put in place (each step says where its session
// stands, \`at\`).
let reads = rereading(async () => {
  let from = selectedApp ? null : talk.from()
  let got = await talked({ open, from }, 'The conversation read again')
  if (signal.aborted) return
  standing = got.standing
  if (got.read) {
    let missing = talk.read(got.read)
    redrawn()
    if (missing.length && !reads.behind(got)) await left(missing)
    if (signal.aborted) return
  }
  if (got.aside) happening.set(got.aside), show()
  if (got.title) titled(got.title)
  dates(document)
  return got
})
let read = () => signal.aborted || open == 'new' ? Promise.resolve() : reads.read()
// Each step the Operator takes arrives on the conversation's row as the
// lines it changed, each as the entries it draws, which the conversation
// draws as the server does (operator-talk.ts); a conversation the page has
// not drawn yet (a request just taken up) reads the page again, and another
// one's step is not this page's.
let movePage = pageGo(document, here, open == root ? 'new' : open, signal,
  () => !box.closest('[hidden], [inert]') && !document.activeElement?.closest('#menu, dialog[open]'),
  () => selectedApp?.slug,
  ${JSON.stringify(follows)})
let offer = (o, recovered = false) => {
  if ((talk.task() || root) == o?.task && o.go?.length) {
    queueMicrotask(() => movePage(o.go, recovered).catch((error) => globalThis.reportError?.(error)))
  }
}
let hear = (o) => {
  changing(o)
  offer(o)
  if (!talk.task()) return void refresh()
  if (o.refresh) return void refresh()
  if (talk.task() != o.task) return
  if ('turn' in o) happening.turn(o.turn)
  if (o.helping) helped(o.helping)
  if (o.active) happening.work(o.active), show(), lengthy()
  standing = undefined
  talk.heard(o)
  dates(document)
  reads.heard(o.at)
  doing(o.caption || o.writing ? talk.doing() : o.doing)
  keepChat()
}
// The conversation's row (@yaks/operator/operator-talk): answered whole as
// its watch opens, again after a reconnect (\`opened\`), with where the
// conversation stands; then each step (\`n\` one more; one skipped reads the
// page again), and a reply's words as written so far, drawn as a settled
// reply until the step that wrote it lands.
let chatShowing = () => !signal.aborted && !box.closest('[hidden], [inert]')
box.closest('[data-talk-view]')?.addEventListener('yak-viewed', () => {
  if (!chatShowing()) turns.obscured()
}, { signal })
let heeded = { n: 0 }, replying = ''
let unhear = conversation.hear((told) => {
  let { at, read, recover, step, offered } = heed(heeded, told, standing)
  heeded = at
  if (offered) offer(offered, true)
  if (step) hear(step)
  if (recover) conversation.recover()
  if (read) refresh()
  talk.hearing(told.captions)
  if (!told.typing) return void (replying = '')
  let mark = told.writingChat
  if (told.typing == replying || talk.task() != (mark?.root ?? told.writing) && talk.task() != told.writing) return
  let text = replying = told.typing
  if (text.trim()) for (let id of told.turns ?? []) turns.heard(id)
  talk.typed(text, mark?.root == talk.task() ? mark : undefined, () => {
    if (!text.trim()) return
    for (let id of told.turns ?? []) turns.visible(id, 'reply', chatShowing)
  })
  doing('writing')
})
// The page graph opens its own socket again, and the conversation's row then
// says whether to read it again (\`heed\`). Opening again may follow a deploy,
// which the page takes at its next link (@yaks/site static/deploy.js).
let opened = false
let unlive = conversation.connected((open) => {
  if (!open) return
  if (opened) dispatchEvent(new Event('yak-reconnect'))
  opened = true
})
// Words sent from the box are drawn in the conversation at once, under the
// id the box chose for them (\`talk.sent\`), and go to this page's door with
// the rest of its form, the files held with them, in the request that spends
// their draft, so the draft is spent only once the door has taken them in.
// Words it did not take come off the conversation and are back in the box,
// with their files, and the page says why. Words for the person's
// conversation sent from another page open it once the door has them.
let send = async (b, replyTo) => {
  let request = b.entity.eid
  turns.start(request)
  submission = new FormData(form)
  submission.set('request', request)
  let here = talk.task() == root || Boolean(given.asking.thread && talk.task())
  screen.send(submission, !here)
  // The tab of the app beside the chat in front of them, and which preview.
  let made = document.querySelector('input[name=made]:checked')
  let preview = document.querySelector('input[name=preview]:checked')?.value ??
    document.querySelector('iframe[data-frame]')?.dataset.frame
  if (made) submission.set('made', made.value)
  if (preview) submission.set('preview', preview)
  submission.set('say', b.content.body)
  let files = submission.getAll('file').filter((f) => f.name)
  let back = here && talk.sent(request, b.content.body, files.map((f) => f.name), [], replyTo)
  if (here) boxed.hold([])
  boxed.set({ sending: true, said: here ? '' : 'Sending…', error: '' })
  try {
    let saved = await boxed.spend(request)
    if (signal.aborted) return
    if (!saved) {
      turns.forget(request)
      if (back) back(), boxed.hold(files)
      failed(failedSend)
      return
    }
    boxed.hold([])
    boxed.set({ request: crypto.randomUUID(), said: 'Message saved.' })
    if (here) {
      void turns.visible(request, 'acknowledgment', chatShowing)
      return void refresh()
    }
    let sentAt = turns.handoff(request)
    if (sentAt != null) keepTurn(window, '${space.eid}', '${who.person}', request, sentAt)
    let app = canvas()
    location.assign(chats + request + (app ? '?app=' + encodeURIComponent(app.dataset.app) : ''))
  } catch (error) {
    turns.forget(request)
    if (back) back(), boxed.hold(files)
    failure(failedSend)(error)
  } finally { if (!signal.aborted) boxed.set({ sending: false }) }
}
// A form sent on a reply's part is a message of theirs, sent beside whatever
// the box holds: the box's draft and files stay as they are.
let say = async (words) => {
  let request = crypto.randomUUID()
  turns.start(request)
  let sent = new FormData(form)
  sent.delete('file')
  sent.set('request', request)
  sent.set('say', words)
  screen.send(sent)
  let back = talk.sent(request, words, [], [])
  try {
    let response = await fetch('${at}', {
      method: 'POST', body: sent,
      headers: { '${BROWSER_ZONE}': Intl.DateTimeFormat().resolvedOptions().timeZone },
    })
    if (!response.ok) throw new Error('Sending a message failed (' + response.status + ')')
    turns.received(request)
    await response.body?.cancel()
    if (!signal.aborted) void refresh()
  } catch (error) {
    turns.forget(request)
    back()
    failure(failedSend)(error)
  }
}
signal.addEventListener('abort', () => {
  clearInterval(datesBeat)
  unhear()
  unlive()
  turns.close()
  conversation.close()
  boxed?.close()
  happening.close()
  talk.close()
  drafts.close()
}, { once: true })
} else drafts.close()
}
</script>`
