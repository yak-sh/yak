// Edit mode on an app's page: the words a member may type over where they
// stand. public/edit.js draws the pencil and loads this, served at the app's
// `./api/_edit.js` (assets.ts), once it is pressed. The app's authority
// determines whether a save releases its copy or sends it for review.
//
// Each element naming a snippet (`data-copy`, @yaks/copy) is outlined, and a
// press on one lets the person type over it. What they type is their draft
// at `copy:<key>` (@yaks/draft): kept as they type, there after a reload and
// on their other devices, and shown in place of the page's words while edit
// mode is on. Escape, or Enter in a snippet of one line, leaves it, what was
// typed kept (@yaks/ux/edit-keys). A slot's child (`data-copy-slot`) is not
// typed over; it holds its place in the sentence. While editing, nothing on
// the page acts on a press: links do not go and buttons do not press.
//
// A list (`data-copy-list`) is edited item by item, each of its child
// elements an item of plain text. Enter adds an item after the one typed in,
// drawn as the list's first item was, taking what followed the caret; Backspace
// in an empty item removes it, and so does leaving it empty. An item moves by
// its handle, dragged with a mouse or a finger, or with Alt and an arrow key.
// The list's draft is all its items, at `copy-list:<key>`, and Save sends them
// as one list.
//
// The panel beside the pencil counts the person's changes to this app and
// discards them, which empties each draft (the journal keeps what it held).
// Save sends them to the app's `api/save` (@yaks/release/page-save), which sets them in its
// copy.json and releases it. Its note is drafted by a model (`api/copy/note`)
// once typing pauses, and shown for the person to change or keep; what they
// type themselves always stands. Save never waits for it: without a note the
// release is described by the words it changed. The page takes them as its
// own words the moment Save is pressed, and the panel says so; the drafts are
// spent only once the
// save answers, so a save refused or failed puts the page's words back,
// leaves every draft as it was and says why. A Save pressed while one is on
// its way goes after it. Done returns the page to browsing while waiting.
// Once a save answers, the panel says which version
// it made and offers Undo (`api/save/undo`), which takes that release back
// and makes the changes drafts again, as they were before Save. How long the
// answer took is timed as a press is (@yaks/timing), at `report`.
// A proposal receipt spends the drafts while keeping the live words in place.
// A page with nothing marked says so, and offers the Operator's chat with the
// ask to mark this page already typed.
import {
  fill,
  join,
  longTranslations,
  names,
  parse,
  valueAt as sourceAt,
} from '@yaks/copy'
import { type Clock, system } from '@yaks/fp'
import { phases } from '@yaks/timing/interaction'
import { editKey } from '@yaks/ux/edit-keys'
import { composing } from '@yaks/ux/composer'

/** What edit mode needs of the person's drafts: the desk client.js gives
 * (`drafts()`, @yaks/draft/browser). */
export type Desk = {
  ready: Promise<void>
  text: (place: string) => string
  type: (place: string, text: string) => void
  spend: (place: string) => Promise<boolean>
  places: () => string[]
  follow: (fn: () => void) => () => void
}

/** Where edit mode draws its panel, and the Operator's chat it offers. */
export type Opts = {
  panel: HTMLElement
  /** The side-car's Composer for feedback on a translation. */
  note: HTMLTemplateElement
  /** The app's address, whose `api/save` Save sends to (`/cookbook/`). */
  at: string
  /** How Save, and a save's time, reach it; the page's own fetch (and
   * beacon) where left out. */
  fetch?: typeof fetch
  /** The Operator's chat for this app (`/manage/<space>?app=<slug>`). */
  ask: string
  /** Open the app's chat pane when the space's standalone chat is unavailable. */
  openChat?: () => void
  /** Send the typed words for review. */
  propose?: boolean
  /** Where a save's time is sent, as a press's is (page-report.ts
   * `interactions`); none sends nothing. */
  report?: string
  /** When a pause in typing has passed; the runtime's clock where left out. */
  clock?: Clock
  /** Edit mode is over: the person pressed Done. */
  done: () => void
}

/** The place a snippet's draft is typed at, or a list's. */
export let placeOf = (key: string, list = false, lang = '') =>
  `${list ? 'copy-list' : 'copy'}${lang ? '@' + lang : ''}:${key}`

// The key and kind a place is the draft of; none for another draft.
let parsePlace = (place: string, lang = '') => {
  for (let list of [false, true]) {
    let at = placeOf('', list, lang)
    if (place.startsWith(at)) return { key: place.slice(at.length), list }
  }
}

/** A list's draft, read back: its items' snippets, or none where the text is
 * not a list. */
export let listOf = (text: string): string[] | null => {
  try {
    let value = JSON.parse(text)
    return Array.isArray(value) && value.every((s) => typeof s == 'string')
      ? value
      : null
  } catch {
    return null
  }
}

/** What a person says the Operator, from a page with nothing marked. */
export let asking = (page: string) =>
  `Let me edit the words on ${page} directly on the page.`

/** How many changes a count is, as the panel says it. */
export let counted = (n: number): string => n == 1 ? '1 change' : `${n} changes`

/** The word for a press where the person is: Tap on a touch screen, Click
 * with a mouse. */
export let pressWord = (win: Pick<Window, 'matchMedia'>): 'Tap' | 'Click' =>
  win.matchMedia?.('(pointer: coarse)').matches ? 'Tap' : 'Click'

/** What the panel says before any change. */
export let hint = (win: Pick<Window, 'matchMedia'>) =>
  `${pressWord(win)} any outlined words to change them.`

/** What the note's box says while it is empty, and while a note is written. */
export let NOTE = 'What changed and why? (optional)'
export let NOTING = 'Writing a note…'

/** How long typing rests before a note is written for it. */
export let REST = 1200

/** What the panel says once Save is pressed, before it has answered. */
export let SAVED = 'Saved'

/** What the panel says once Save has answered. */
export let savedAs = (version: number) => `Saved as version ${version}`

/** The point a save's answer is counted as: from the press until it
 * answered, `server` of it the request's own round trip and the rest its
 * wait behind a save before it. */
export let savePoint = (ms: number, server: number): {
  input: number
  server: number
  script: number
  render: number
  page: string
  target: string
  ms: number
} => ({
  page: 'app',
  target: 'saved',
  ms,
  ...phases(ms, 0, server, 0),
})

class EditRefusal extends Error {}

type SaveReceipt =
  | { version: number | null; keys: string[] }
  | { proposal: string; keys: string[] }

let problem = (e: unknown, fallback: string) => {
  if (e instanceof EditRefusal) return e.message || fallback
  globalThis.reportError?.(e)
  return fallback
}

let EDITING = 'data-yak-editing'
let CHANGED = 'data-yak-changed'
let HANDLE = 'data-yak-handle'
let MOVING = 'data-yak-moving'
let LIST = `[${names.list}]`
let ITEM = `${LIST} > *`
let CSS = `
[${EDITING}] [${names.text}], [${EDITING}] ${ITEM} {
  outline: 1.5px dashed rgb(76 119 62 / 0.75) !important;
  outline-offset: 2px !important;
  cursor: text !important;
}
[${EDITING}] [${names.text}][${CHANGED}],
[${EDITING}] ${LIST}[${CHANGED}] > * {
  outline-color: rgb(201 122 26 / 0.9) !important;
}
@media (hover: hover) and (pointer: fine) {
  [${EDITING}] [${names.text}]:hover, [${EDITING}] ${ITEM}:hover {
    outline-style: solid !important;
  }
}
[${EDITING}] [${names.text}][contenteditable=plaintext-only],
[${EDITING}] [${names.text}][contenteditable=true],
[${EDITING}] ${ITEM}[contenteditable=plaintext-only] {
  outline-style: solid !important;
}
[${EDITING}] [${names.text}] [${names.slot}] {
  cursor: default !important;
}
[${EDITING}] ${ITEM}[${MOVING}] {
  outline-style: solid !important;
  opacity: 0.7 !important;
}
[${HANDLE}] {
  position: absolute !important;
  z-index: 2147483646 !important;
  box-sizing: border-box !important;
  width: 22px !important;
  height: 28px !important;
  margin: 0 !important;
  padding: 4px !important;
  border: 1px solid rgb(76 119 62 / 0.5) !important;
  border-radius: 6px !important;
  background: #fffdf8 radial-gradient(circle, rgb(76 119 62) 1.5px,
    transparent 1.75px) 0 0 / 6px 6px content-box !important;
  box-shadow: 0 1px 3px rgb(82 56 40 / 0.22) !important;
  cursor: grab !important;
  touch-action: none !important;
  user-select: none !important;
  -webkit-user-select: none !important;
}
[${HANDLE}][hidden] { display: none !important }
[${HANDLE}][${MOVING}] { cursor: grabbing !important }
@media (pointer: coarse) {
  [${HANDLE}] {
    width: 30px !important;
    height: 36px !important;
    padding: 8px !important;
  }
}
`
// What a page's own code hears of a press or a keystroke while editing:
// nothing. The words still take the keyboard; only the app's handlers and
// the browser's going and pressing are stopped.
let PRESSES = [
  'pointerdown',
  'mousedown',
  'touchstart',
  'click',
  'dblclick',
  'auxclick',
  'submit',
]
// The presses whose own act is going or pressing, which never happens.
let STOPS = ['click', 'dblclick', 'auxclick', 'submit']
let KEYS = ['keydown', 'keypress', 'keyup', 'beforeinput', 'input']

// An element's own words: the nodes it came with, or once Save has set its
// snippet, none, and it is drawn showing the value.
type Held = { was: Node[] | null; value: string }

/** The snippet an element shows, read from its nodes. */
export let valueOf = (el: Element): string =>
  join([...el.childNodes].map((node) => {
    if (node.nodeType == 3) return node.textContent ?? ''
    if (node.nodeType != 1) return ''
    let child = node as Element
    let slot = child.getAttribute(names.slot)
    if (slot != null) return { slot }
    return child.tagName == 'BR' ? '\n' : child.textContent ?? ''
  }))

// A list item's snippet: its words, a line.
let itemValue = (item: Element) => valueOf(item).replace(/\s*\n\s*/g, ' ')

/** A list's items' snippets, as its draft holds them. */
export let listValue = (list: Element): string =>
  JSON.stringify([...list.children].map(itemValue))

// A list drawn showing `value`, the items it has kept and each new one drawn
// as `like`.
let drawList = (list: Element, value: string, like: Element) => {
  let want = listOf(value) ?? []
  let have = [...list.children]
  want.forEach((text, i) => {
    let item = have[i] ?? list.appendChild(like.cloneNode(false) as Element)
    if (valueOf(item) != text) draw(item, text)
  })
  for (let item of have.slice(want.length)) item.remove()
}

/** An element drawn showing `value`, its slots' own children kept. */
export let draw = (el: Element, value: string): void => {
  let slotted: Record<string, Element> = {}
  for (let child of el.children) {
    let slot = child.getAttribute(names.slot)
    if (slot != null) slotted[slot] = child
  }
  let doc = el.ownerDocument
  el.replaceChildren(
    ...fill(value, slotted).map((part) =>
      typeof part == 'string' ? doc.createTextNode(part) : part
    ),
  )
}

/** Edit mode that is on: the element picked, and how to leave it. */
export type Editing = {
  picked: () => Element | null
  stop: (leaving?: Promise<void>) => Promise<void>
}

/** Edit mode on `doc`, until `stop()`. */
export let editMode = (
  doc: Document,
  drafts: Desk,
  opts: Opts,
): Editing => {
  let win = doc.defaultView!
  let proposing = opts.propose === true
  let page = doc.documentElement
  let base = page.getAttribute('data-yak-copy-source')
  let lang = base && page.lang != base ? page.lang : ''
  let version = Number(page.getAttribute('data-yak-copy-version'))
  let parsed = (p: string) => parsePlace(p, lang)
  // What can be typed over: each element showing a snippet, and each list,
  // whose items are its children. A snippet inside a list is the list's.
  let lists = [...doc.querySelectorAll(LIST)].filter((el) =>
    el.firstElementChild && !el.parentElement?.closest(LIST)
  )
  let like = new Map(
    lists.map((el) => [el, el.firstElementChild!.cloneNode(false) as Element]),
  )
  let marked = [
    ...[...doc.querySelectorAll(`[${names.text}]`)].filter((el) =>
      !el.closest(LIST)
    ),
    ...lists,
  ]
  let isList = (el: Element) => like.has(el)
  let valueAt = (el: Element) => isList(el) ? listValue(el) : valueOf(el)
  let drawAt = (el: Element, value: string) =>
    isList(el) ? drawList(el, value, like.get(el)!) : draw(el, value)
  let placeAt = (el: Element) =>
    isList(el)
      ? placeOf(el.getAttribute(names.list)!, true, lang)
      : placeOf(el.getAttribute(names.text)!, false, lang)
  // The element typed in, or the list whose item it is.
  let unitOf = (el: Element) =>
    el.parentElement && isList(el.parentElement) ? el.parentElement : el
  let held = new Map<Element, Held>()
  for (let el of marked) {
    held.set(el, {
      // Edits mutate text in place. Keep original elements for their event
      // handlers, and copies of text and list items for restoring the page.
      was: [...el.childNodes].map((n) =>
        isList(el) || n.nodeType == 3 ? n.cloneNode(true) : n
      ),
      value: '',
    })
  }
  for (let [el, h] of held) h.value = valueAt(el)
  // Everything below goes by place: a snippet's `copy:<key>`, a list's
  // `copy-list:<key>`.
  let confirmed = (place: string) =>
    held.get(marked.find((el) => placeAt(el) == place)!)?.value ?? ''
  // A place can have several submitted values, in request order.
  let pending = new Map<string, string[]>()
  let sending = (place: string) => pending.get(place)?.at(-1)
  let own = (place: string) =>
    (!proposing ? sending(place) : undefined) ?? confirmed(place)
  let becomes = (place: string, value: string) => {
    for (let [el, h] of held) {
      if (placeAt(el) == place) Object.assign(h, { was: null, value })
    }
  }
  // A person's draft at a place; a list's that is no list is none.
  let draftAt = (place: string) => {
    let text = drafts.text(place)
    return text && parsed(place)?.list && !listOf(text) ? '' : text
  }
  let shows = (place: string) => draftAt(place) || own(place)
  // A draft is a change while it differs from the page's own words.
  let changed = (place: string) => {
    let text = draftAt(place)
    return !!text && text != (sending(place) ?? confirmed(place))
  }

  let sheet = style(doc)
  doc.documentElement.setAttribute(EDITING, '')
  let active: Element | null = null
  let picked: Element | null = null
  let locked: Element[] = []
  let ready = false
  let closed = false

  // An item's handle: beside the item pressed into or pointed at, and
  // dragged to move it among its list's items.
  let handle = doc.createElement('div')
  handle.setAttribute(HANDLE, '')
  handle.setAttribute('data-yak-preserve', '')
  handle.setAttribute('role', 'button')
  handle.setAttribute('aria-label', 'Drag to move this item')
  handle.hidden = true
  doc.documentElement.append(handle)
  let handled: Element | null = null
  let grip = (item: Element | null) => {
    handled = item
    handle.hidden = !item
    let box = item?.getBoundingClientRect?.()
    if (!item || !box) return
    let size = handle.offsetWidth || 24
    let x = Math.max(2, box.left - size - 6) + win.scrollX
    let y = box.top + box.height / 2 - (handle.offsetHeight || 28) / 2 +
      win.scrollY
    handle.style.left = `${x}px`
    handle.style.top = `${y}px`
  }
  let itemAt = (target: EventTarget | null) => {
    let el = target instanceof win.Element ? target : null
    for (; el; el = el.parentElement) {
      if (el.parentElement && isList(el.parentElement)) return el
    }
    return null
  }
  // A list's draft, typed from what it shows now; back to its own items, it
  // is no change.
  let typeList = (list: Element) => {
    let place = placeAt(list), value = listValue(list)
    if (value != own(place) || pending.has(place)) drafts.type(place, value)
    else if (drafts.text(place)) drafts.spend(place)
  }

  // The caret at the start or end of `el`, where the browser has one.
  let caret = (el: Element, end: boolean) => {
    let sel = win.getSelection?.()
    if (!sel || !doc.createRange) return
    let range = doc.createRange()
    range.selectNodeContents(el)
    range.collapse(!end)
    sel.removeAllRanges()
    sel.addRange(range)
  }
  // Where the caret stands in an item's words, and where the selection ends:
  // at its end where the browser says nothing.
  let split = (item: Element) => {
    let text = item.textContent ?? ''
    let sel = win.getSelection?.()
    if (!sel?.rangeCount || !doc.createRange) return [text, '']
    let range = sel.getRangeAt(0)
    if (!item.contains(range.startContainer)) return [text, '']
    let upTo = (node: Node, offset: number) => {
      let r = doc.createRange()
      r.selectNodeContents(item)
      r.setEnd(node, offset)
      return r.toString().length
    }
    return [
      text.slice(0, upTo(range.startContainer, range.startOffset)),
      text.slice(upTo(range.endContainer, range.endOffset)),
    ]
  }
  // A new item after `item`, holding what followed the caret.
  let addAfter = (item: Element) => {
    let list = item.parentElement!
    let [before, after] = split(item)
    let next = like.get(list)!.cloneNode(false) as Element
    item.textContent = before
    next.textContent = after
    item.after(next)
    typeList(list)
    edit(next)
    caret(next, false)
  }
  // `item` gone, the caret at the end of the one before it.
  let removeItem = (item: Element) => {
    let list = item.parentElement!
    if (list.children.length < 2) return false
    let to = item.previousElementSibling ?? item.nextElementSibling!
    if (active == item) {
      active = null
      item.removeAttribute('contenteditable')
    }
    item.remove()
    typeList(list)
    edit(to)
    caret(to, true)
    return true
  }
  let move = (item: Element, by: -1 | 1) => {
    let to = by < 0 ? item.previousElementSibling : item.nextElementSibling
    if (!to) return
    if (by < 0) to.before(item)
    else to.after(item)
    typeList(item.parentElement!)
    ;(item as HTMLElement).focus?.()
    caret(item, true)
    grip(item)
  }

  let finish = () => {
    let el = active
    if (!el) return
    active = null
    el.removeAttribute('contenteditable')
    for (let child of locked) child.removeAttribute('contenteditable')
    locked = []
    let unit = unitOf(el)
    // An item left empty is no item.
    if (unit != el && !itemValue(el) && unit.children.length > 1) {
      if (handled == el) grip(null)
      el.remove()
      typeList(unit)
    }
    let place = placeAt(unit)
    // Typed back to the page's own words, it is no change, unless a save on
    // its way made them those words.
    if (
      drafts.text(place) && valueAt(unit) == own(place) && !pending.has(place)
    ) {
      drafts.spend(place)
    }
  }
  let edit = (el: Element) => {
    if (el == active || !ready) return
    finish()
    active = picked = el
    showSource(unitOf(el))
    for (let child of el.children) {
      if (child.hasAttribute(names.slot)) {
        child.setAttribute('contenteditable', 'false')
        locked.push(child)
      }
    }
    el.setAttribute('contenteditable', 'plaintext-only')
    ;(el as HTMLElement).focus?.()
    if (unitOf(el) != el) grip(el)
  }
  let ours = (e: Event) =>
    !(e.target instanceof win.Node) ||
    !doc.body?.contains(e.target as Node) &&
      !doc.head?.contains(e.target as Node)
  // The element a press lands in: an item, or the nearest snippet.
  let pressedIn = (target: Element) =>
    itemAt(target) ??
      (target.closest?.(`[${names.text}]`) as Element | null)
  let pressed = (e: Event) => {
    if (ours(e)) return
    e.stopImmediatePropagation()
    let el = pressedIn(e.target as Element)
    let ok = !!el && held.has(unitOf(el))
    // The caret goes where the press landed, and a touch still scrolls:
    // only going and pressing stop.
    if (!STOPS.includes(e.type)) {
      if (e.type == 'touchstart') return
      if (ok) edit(el!)
      else finish()
      return
    }
    if (ok) edit(el!)
    e.preventDefault()
  }
  let typed = (e: Event) => {
    if (ours(e) || !active) return
    if (!active.contains(e.target as Node)) return
    e.stopImmediatePropagation()
    let key = e as KeyboardEvent
    if (e.type == 'keydown' && editKey(key) == 'cancel') return finish()
    let unit = unitOf(active)
    if (unit != active) {
      let item = active
      let kind = (e as InputEvent).inputType
      let down = e.type == 'keydown' && !key.isComposing
      // Enter adds an item, on a keyboard that says so or one that only
      // says what it would insert.
      if (
        down && key.key == 'Enter' && !key.shiftKey ||
        e.type == 'beforeinput' &&
          (kind == 'insertParagraph' || kind == 'insertLineBreak')
      ) {
        e.preventDefault()
        return addAfter(item)
      }
      if (
        (down && key.key == 'Backspace' ||
          e.type == 'beforeinput' && kind == 'deleteContentBackward') &&
        !item.textContent
      ) {
        if (removeItem(item)) e.preventDefault()
        return
      }
      if (down && key.altKey && /^Arrow(Up|Down)$/.test(key.key)) {
        e.preventDefault()
        return move(item, key.key == 'ArrowUp' ? -1 : 1)
      }
      if (e.type == 'input') {
        typeList(unit)
        grip(item)
      }
      return
    }
    // A snippet is a line unless it already holds more than one.
    let multi = own(placeAt(active)).includes('\n')
    if (e.type == 'keydown' && editKey(key, multi) == 'keep') {
      e.preventDefault()
      return finish()
    }
    if (e.type == 'input') {
      drafts.type(placeAt(active), valueOf(active))
      showSource(active)
    }
  }
  let left = (e: Event) => {
    if (active && e.target == active) finish()
  }
  // Pointed at with a mouse, an item shows its handle.
  let over = (e: Event) => {
    if (ours(e) || moving) return
    let item = itemAt(e.target)
    if (item && item != handled) grip(item)
  }
  // An item dragged by its handle goes where it is dragged to: before or
  // after the item whose middle is nearest, as it came from above or below.
  let moving: Element | null = null
  let lift = (e: Event) => {
    let item = handled
    if (!item || !ready) return
    e.preventDefault()
    if (active && active != item) finish()
    moving = item
    item.setAttribute(MOVING, '')
    handle.setAttribute(MOVING, '')
    let id = (e as PointerEvent).pointerId
    if (id != null) handle.setPointerCapture?.(id)
  }
  let drag = (e: Event) => {
    let item = moving
    if (!item) return
    e.preventDefault()
    let { clientX: x, clientY: y } = e as PointerEvent
    let near = (el: Element) => {
      let b = el.getBoundingClientRect()
      return Math.hypot(b.left + b.width / 2 - x, b.top + b.height / 2 - y)
    }
    let others = [...item.parentElement!.children]
    let to = others.reduce((a, b) => near(b) < near(a) ? b : a)
    if (to == item) return
    let after = others.indexOf(to) > others.indexOf(item)
    if (after) to.after(item)
    else to.before(item)
    grip(item)
  }
  let drop = () => {
    let item = moving
    if (!item) return
    moving = null
    item.removeAttribute(MOVING)
    handle.removeAttribute(MOVING)
    if (item.parentElement) typeList(item.parentElement)
    grip(item)
  }
  for (let type of PRESSES) win.addEventListener(type, pressed, true)
  for (let type of KEYS) win.addEventListener(type, typed, true)
  doc.addEventListener('focusout', left, true)
  win.addEventListener('pointerover', over, true)
  handle.addEventListener('pointerdown', lift)
  handle.addEventListener('pointermove', drag)
  handle.addEventListener('pointerup', drop)
  handle.addEventListener('pointercancel', drop)
  handle.addEventListener('lostpointercapture', drop)
  let regrip = () => handled && grip(handled.isConnected ? handled : null)
  win.addEventListener('resize', regrip)

  let panel = opts.panel
  let message = doc.createElement('textarea')
  message.rows = 2
  message.placeholder = NOTE
  message.setAttribute(
    'aria-label',
    proposing ? 'Proposal message' : 'Release message',
  )
  message.dataset.releaseMessage = ''
  message.className = 'Field'
  let release = lang ? 'copy-message@' + lang : 'copy-message'
  // The person's own note, a cleared one included, stands over a written one.
  let theirs = false
  message.addEventListener('input', () => {
    theirs = true
    drafts.type(release, message.value)
    redraw()
  })
  // The kit's press (@yaks/ui Button), as the side-car's sheet draws it.
  let button = (says: string, press: () => void, mod = 'quiet') => {
    let b = doc.createElement('button')
    b.type = 'button'
    b.className = `Button Button-${mod}`
    b.textContent = says
    b.addEventListener('click', press)
    return b
  }
  let done = button('Done', () => opts.done())
  let mine = () => drafts.places().filter(parsed)
  let discard = button('Discard', () => {
    theirs = false
    if (drafts.text(release)) drafts.spend(release)
    for (let place of mine()) {
      if (!pending.has(place)) drafts.spend(place)
    }
  })
  discard.dataset.discard = ''
  let count = doc.createElement('span')
  count.setAttribute('aria-live', 'polite')
  let said = doc.createElement('span')
  said.setAttribute('aria-live', 'polite')
  let send = opts.fetch ?? win.fetch.bind(win)
  let door = (path: string) =>
    new URL(`api/${path}`, new URL(opts.at, win.location.href))
  let post = async (path: string, body: unknown) => {
    let to = door(path)
    let sent = JSON.stringify(body)
    let res = await send(to, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: sent,
      // A save already shown goes on if the page is closed under it; the
      // browser carries no more than 64 KB that way.
      keepalive: sent.length < 60_000,
    })
    if (!res.ok) {
      await res.body?.cancel()
      throw new EditRefusal(
        res.status == 401
          ? 'Sign in again to edit this app.'
          : res.status == 403
          ? 'You need permission to edit this app.'
          : res.status == 409
          ? 'Reload to see the latest changes.'
          : res.status == 503
          ? 'The app is busy. Please try again.'
          : '',
      )
    }
    return await res.json()
  }
  // The note written for the changes as they stand, known by those changes, so
  // one for earlier words is never shown or sent.
  let noted = { of: '', note: '' }
  let asked = ''
  let cancel = () => {}
  let valueFor = (place: string, text: string) =>
    parsed(place)!.list ? listOf(text) ?? [] : text
  let writeNote = async (of: string, changes: unknown) => {
    try {
      let { note } = await post('copy/note', {
        changes,
        title: doc.title,
        words: marked.map((el) => el.textContent?.trim()).join('\n')
          .slice(0, 4000),
      })
      noted = { of, note }
    } catch (e) {
      // The door reports its own failures; the note stays the person's to
      // write, or to leave out.
      problem(e, '')
    }
    if (asked == of) asked = ''
    if (noted.of != of) noted = { of, note: '' }
    redraw()
  }
  // The note to show with `places` changed, asked for once typing rests.
  let noteOn = (places: string[]) => {
    let own = drafts.text(release)
    let changes = places.map((place) => ({
      before: valueFor(place, confirmed(place)),
      after: valueFor(place, draftAt(place)),
    }))
    let of = places.length ? JSON.stringify([places, changes]) : ''
    let wanted = of && !own && !theirs && noted.of != of ? of : ''
    if (wanted != asked) {
      cancel()
      cancel = () => {}
      asked = wanted
      if (wanted) {
        cancel = (opts.clock ?? system).after(
          REST,
          () => void writeNote(of, changes),
        )
      }
    }
    message.placeholder = wanted ? NOTING : NOTE
    return own || (!theirs && noted.of == of ? noted.note : '')
  }
  let review = doc.createElement('section')
  review.hidden = true
  let sourceText = doc.createElement('div')
  sourceText.setAttribute('aria-live', 'polite')
  let length = doc.createElement('div')
  length.setAttribute('role', 'status')
  let selected: Element | undefined
  let source = lang
    ? send(door(`copy?lang=${encodeURIComponent(base!)}`)).then(async (res) => {
      if (!res.ok || version != Number(res.headers.get('x-yak-copy-version'))) {
        throw new EditRefusal('Reload to see the source text for this version.')
      }
      return parse(await res.text())
    }).catch((e: Error) => e)
    : Promise.resolve({})
  let sourceValue = async (key: string) => {
    let values = await source
    if (values instanceof Error) throw values
    return sourceAt(values, key)
  }
  let showSource = async (el: Element) => {
    if (!lang) return
    selected = el
    let { key, list } = parsed(placeAt(el))!
    review.hidden = false
    try {
      let value = await sourceValue(key)
      if (selected != el) return
      sourceText.textContent = value === undefined
        ? 'This snippet has no source text.'
        : `Source (${base}): ${
          Array.isArray(value) ? value.join(' • ') : value
        }`
      let copy = list ? listOf(valueAt(el)) : valueAt(el)
      let wide = value !== undefined && copy !== null &&
        longTranslations({ [key]: value }, { [key]: copy }).length > 0
      let phone = win.innerWidth <= 480 && el.clientWidth > 0 &&
        (el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight)
      length.textContent = phone
        ? 'This translation overflows at this width.'
        : wide
        ? 'Check this longer translation at phone width.'
        : ''
    } catch (e) {
      if (selected == el) {
        sourceText.textContent = problem(e, 'The original text is unavailable.')
      }
    }
  }
  let sendTranslation = async (form: HTMLFormElement) => {
    let noteField = form.querySelector('textarea')!
    let sendNote = form.querySelector('button')!
    if (!selected || !noteField.value.trim()) return
    let { key } = parsed(placeAt(selected))!
    sendNote.disabled = true
    let note = noteField.value
    try {
      // This app may have released the editor’s last correction in this tab.
      let result = await post('copy/suggest', {
        locale: lang,
        key,
        note,
        version,
      })
      version = result.version
      if (noteField.value == note) noteField.value = ''
      said.textContent = 'Translation note sent.'
    } catch (e) {
      said.textContent = problem(e, 'The note could not be sent.')
    } finally {
      sendNote.disabled = false
    }
  }
  if (lang) review.append(sourceText, length)
  if (lang && !proposing) {
    review.append(opts.note.content.cloneNode(true))
    let form = review.querySelector('form')!
    composing(form)
    form.addEventListener('submit', (ev) => {
      ev.preventDefault()
      sendTranslation(form)
    })
  }
  // The last save, for Undo: its version, what it sent, and the words each
  // place had before it.
  let last: {
    version: number
    sent: Record<string, string>
    before: Record<string, string>
  } | null = null
  let perf = win.performance
  let timed = (ms: number, server: number) => {
    if (!opts.report) return
    let body = JSON.stringify({
      id: win.crypto.randomUUID(),
      at: Math.floor(perf.timeOrigin + perf.now()),
      points: [savePoint(ms, server)],
    })
    let to = new URL(opts.report, win.location.href).href
    if (!opts.fetch && win.navigator.sendBeacon?.(to, body)) return
    void send(to, { method: 'POST', body, keepalive: true })
      .catch(() => {/* a time can be lost with the page */})
  }
  // Saves and Undo go one after another, each after the one before answered.
  let turn = Promise.resolve()
  let saves = 0
  let save = button(proposing ? 'Send for review' : 'Save', () => {
    let began = perf.now()
    finish()
    let sent: Record<string, string> = {}
    for (let place of mine()) {
      if (changed(place)) sent[place] = draftAt(place)
    }
    let places = Object.keys(sent)
    if (!places.length) return
    let note = message.value
    for (let place of places) {
      let values = pending.get(place)
      if (!values) pending.set(place, values = [])
      values.push(sent[place])
    }
    // What the app's door is sent: each key's text, or a list's items.
    let copy = Object.fromEntries(places.map((place) => {
      let { key, list } = parsed(place)!
      return [key, list ? listOf(sent[place]) : sent[place]]
    }))
    theirs = false
    let n = ++saves
    said.textContent = proposing ? 'Sending for review…' : SAVED
    undo.hidden = true
    redraw()
    turn = turn.then(async () => {
      let before = Object.fromEntries(
        places.map((place) => [place, confirmed(place)]),
      )
      let asked = perf.now()
      try {
        let seen = lang
          ? Object.fromEntries(
            await Promise.all(
              Object.keys(copy).map(
                async (key) => [key, await sourceValue(key)] as const,
              ),
            ),
          )
          : undefined
        let receipt: SaveReceipt = await post('save', {
          copy,
          ...note.trim() ? { message: note } : {},
          ...proposing ? { propose: true } : {},
          ...lang ? { locale: lang, source: seen } : {},
        })
        let proposed = 'proposal' in receipt
        if ('version' in receipt && receipt.version != null) {
          version = receipt.version
        }
        if (message.value == note) message.value = ''
        if (note && drafts.text(release) == note) drafts.spend(release)
        for (let place of places) {
          if (!proposed) becomes(place, sent[place])
          // Spend only the last submission for this place and only its text.
          if (
            pending.get(place)?.length == 1 &&
            drafts.text(place) == sent[place]
          ) drafts.spend(place)
        }
        if (n != saves) return
        let saved = places.filter((place) =>
          receipt.keys.includes(parsed(place)!.key)
        )
        last = !proposed && saved.length
          ? {
            version,
            sent: Object.fromEntries(
              saved.map((place) => [place, sent[place]]),
            ),
            before,
          }
          : null
        said.textContent = proposed
          ? 'Sent for review.'
          : proposing && !saved.length
          ? 'These words are already live.'
          : savedAs(version)
        undo.hidden = !last
      } catch (e) {
        if (n == saves) last = null
        said.textContent = problem(
          e,
          proposing
            ? 'The changes could not be sent for review.'
            : 'The update could not be saved.',
        ) +
          ' Your changes are still in your draft.'
        if (closed && !panel.childNodes.length) {
          panel.append(said)
        }
      } finally {
        for (let place of places) {
          let values = pending.get(place)!
          values.shift()
          if (!values.length) pending.delete(place)
        }
        if (closed) restorePage()
        else redraw()
        let now = perf.now()
        timed(now - began, now - asked)
      }
    })
  }, 'go')
  save.dataset.save = ''
  let undo = button('Undo', () => {
    let was = last
    if (!was) return
    last = null
    undo.disabled = true
    turn = turn.then(async () => {
      try {
        let back = await post('save/undo', { version: was.version })
        version = back.version
        for (let [place, text] of Object.entries(was.sent)) {
          becomes(place, was.before[place])
          if (!drafts.text(place)) drafts.type(place, text)
        }
        undo.hidden = true
        said.textContent = `Version ${was.version} is taken back. ` +
          'Your changes are drafts again.'
      } catch (e) {
        last = was
        said.textContent = problem(e, 'The update could not be undone.')
        if (closed && !panel.childNodes.length) panel.append(said)
      } finally {
        undo.disabled = false
        if (closed) restorePage()
        else redraw()
      }
    })
  })
  undo.dataset.undo = ''
  undo.hidden = true
  let actions = (...buttons: HTMLButtonElement[]) => {
    let row = doc.createElement('div')
    row.className = 'Sidecar_Actions'
    row.append(...buttons)
    return row
  }
  let changesRow = actions(save, discard)
  message.hidden = changesRow.hidden = true
  if (!marked.length) {
    let says = doc.createElement('p')
    says.textContent = 'Nothing on this page is editable yet.'
    let ask: HTMLElement
    if (opts.openChat) ask = button('Open Operator chat', opts.openChat)
    else {
      let link = doc.createElement('a')
      let to = new URL(opts.ask)
      to.searchParams.set('say', asking(win.location.href))
      link.href = to.href
      link.target = '_blank'
      link.rel = 'noopener'
      link.textContent = 'Ask the Operator to make it editable'
      ask = link
    }
    panel.replaceChildren(says, ask, actions(done))
  } else {
    let instructions = doc.createElement('p')
    instructions.className = 'Sidecar_Words'
    instructions.textContent = hint(win)
    count.textContent = 'Loading your changes…'
    panel.replaceChildren(
      instructions,
      count,
      message,
      changesRow,
      said,
      ...lang ? [review] : [],
      proposing ? actions(done) : actions(undo, done),
    )
  }

  // Every element shows its key's draft, or the page's words where it has
  // none, drawn again as a draft changes here or on another device. The one
  // being typed in is left alone while it already shows its draft.
  let redraw = () => {
    if (!ready || closed) return
    let places = mine().filter(changed)
    count.textContent = places.length ? counted(places.length) : ''
    message.hidden = changesRow.hidden = !places.length
    let note = noteOn(places)
    if (message.value != note) message.value = note
    for (let el of marked) {
      let place = placeAt(el), value = shows(place)
      el.toggleAttribute(CHANGED, changed(place))
      if (valueAt(el) != value) drawAt(el, value)
    }
    regrip()
  }
  let restorePage = () => {
    if (doc.documentElement.hasAttribute(EDITING)) return
    for (let [el, h] of held) {
      el.removeAttribute(CHANGED)
      let place = placeAt(el), value = own(place)
      if (h.was && !pending.has(place)) el.replaceChildren(...h.was)
      else if (valueAt(el) != value) drawAt(el, value)
    }
  }
  let stop = () => {}
  drafts.ready.then(() => {
    if (closed) return
    ready = true
    stop = drafts.follow(redraw)
  }, () => {
    count.textContent = 'Your changes could not be read. Try again.'
  })

  return {
    picked: (): Element | null => picked?.isConnected ? picked : null,
    stop: (leaving?: Promise<void>): Promise<void> => {
      closed = true
      cancel()
      finish()
      stop()
      for (let type of PRESSES) win.removeEventListener(type, pressed, true)
      for (let type of KEYS) win.removeEventListener(type, typed, true)
      doc.removeEventListener('focusout', left, true)
      win.removeEventListener('pointerover', over, true)
      win.removeEventListener('resize', regrip)
      handle.remove()
      doc.documentElement.removeAttribute(EDITING)
      restorePage()
      sheet()
      if (leaving) {
        let first = panel.firstChild
        void leaving.then(() => {
          if (panel.firstChild == first) panel.replaceChildren()
        })
      } else panel.replaceChildren()
      return turn
    },
  }
}

// The outlines, as a sheet of the page's own: a constructed one where the
// browser has them, which a page's style-src does not govern. Answers the
// function that takes it off again.
let style = (doc: Document) => {
  let win = doc.defaultView as (Window & typeof globalThis) | null
  if (win?.CSSStyleSheet && 'adoptedStyleSheets' in doc) {
    let sheet = new win.CSSStyleSheet()
    sheet.replaceSync(CSS)
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet]
    return () => {
      doc.adoptedStyleSheets = doc.adoptedStyleSheets.filter((s) => s != sheet)
    }
  }
  let el = doc.createElement('style')
  el.textContent = CSS
  doc.head.append(el)
  return () => el.remove()
}
