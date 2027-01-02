/**
 * @yaks/dom: a just-enough DOM for Preact to render against outside a browser
 * (the undom trick): elements are plain objects, every mutation marks the tree
 * dirty, and whoever owns the screen paints on the next microtask. A painter is
 * a small reader of this tree: @yaks/tui paints it to a terminal, @yaks/native
 * to native views, so a kit-built app is one tree on both. `install()` swaps
 * `globalThis.document` for this one and hands back the render root plus the
 * restore, so a process that also holds a browser document (a test suite) keeps
 * its own.
 *
 * @module
 */

import { Parser } from 'htmlparser2'

let paint = { fn: () => {} }

/** Register the repaint the next dirty tree asks for. */
export let onPaint = (fn: () => void): void => {
  paint.fn = fn
}

/** What one screen does for itself, where a process holds several: its own
 * repaint, and how a link pressed in it is followed. */
export type Own = { paint?: () => void; follow?: (href: string) => void }

// The screens standing, in the order they were installed.
let screens = new Map<TElement, Own>()
let topOf = (n: TNode): TNode => {
  while (n.parentNode) n = n.parentNode
  return n
}

// The trees changed since the last paint; undefined is every one.
let dirty = new Set<TNode | undefined>()
let flushing = false

// Exported because not every change to the screen is a change to the tree: a
// scroll and a resize move no nodes and still owe a repaint.
/** Ask for a repaint of the screen `at` is in, or of every one; many touches
 * in one turn coalesce into one paint. */
export let touch = (at?: TNode): void => {
  dirty.add(at && topOf(at))
  if (flushing) return
  flushing = true
  queueMicrotask(() => {
    flushing = false
    let tops = dirty
    dirty = new Set()
    let all = tops.has(undefined)
    let shared = all
    for (let top of tops) {
      if (!screens.get(top as TElement)?.paint) shared = true
    }
    if (shared) paint.fn()
    for (let [root, own] of [...screens]) {
      if (all || tops.has(root)) own.paint?.()
    }
  })
}

/** A rectangle of cells: columns left to right, rows top to bottom, the
 * right and bottom edges just past the last. */
export type Box = { left: number; top: number; right: number; bottom: number }

let none: Box = { left: 0, top: 0, right: 0, bottom: 0 }
let union = (a: Box, b: Box): Box => ({
  left: Math.min(a.left, b.left),
  top: Math.min(a.top, b.top),
  right: Math.max(a.right, b.right),
  bottom: Math.max(a.bottom, b.bottom),
})

// What the last paint did: the cells each element painted itself, and the
// elements its sheet hid.
let placed = new Map<TElement, Box>()
let hidden = new Set<TElement>()
let revealed: TElement | undefined
let follow = (_href: string) => {}

/** Say how a pressed link is followed: the app's own navigation, since a
 * painter outside a browser has no location to load. */
export let onNavigate = (fn: (href: string) => void): void => {
  follow = fn
}

/** Record a paint: the screen's lines, each segment's owner the element that
 * painted it, and the elements the sheet hid. Elements measure themselves by
 * it (`getBoundingClientRect`, `checkVisibility`). */
export let place = (
  lines: { text: string; owner?: TElement }[][],
  hid: Set<TElement> = new Set(),
): void => {
  placed = new Map()
  hidden = hid
  lines.forEach((line, top) => {
    let left = 0
    for (let { text, owner } of line) {
      let cells = { left, top, right: left + text.length, bottom: top + 1 }
      let had = owner && placed.get(owner)
      if (owner && text) placed.set(owner, had ? union(had, cells) : cells)
      left = cells.right
    }
  })
}

/** The base node: parent link, sibling walk, and self-removal. */
export class TNode {
  /** The element this node hangs from, or null when detached. */
  parentNode: TElement | null = null
  /** The node after this one under the same parent. */
  get nextSibling(): TNode | null {
    let sibs = this.parentNode?.childNodes
    return sibs ? sibs[sibs.indexOf(this) + 1] ?? null : null
  }
  /** Whether it hangs under a screen's root, as a browser's node hangs in
   * its document. */
  get isConnected(): boolean {
    return this.parentNode?.isConnected ??
      (this as { localName?: string }).localName == 'root'
  }
  /** Detach this node from its parent. */
  remove() {
    this.parentNode?.removeChild(this)
  }
}

/** A text node; writing `data` dirties the tree. */
export class TText extends TNode {
  /** DOM node type, as Preact expects to read it. */
  nodeType = 3
  private text: string
  constructor(text: unknown) { // preact passes numbers through raw
    super()
    this.text = String(text)
  }
  /** The characters this node holds. */
  get data(): string {
    return this.text
  }
  set data(v: string) {
    this.text = String(v)
    touch(this)
  }
}

// The selector of a popover standing open.
let OPEN = ':popover-open'

/** An element: children, class, attributes, listeners. */
export class TElement extends TNode {
  // Preact uses native property presence to normalize event names to lowercase.
  onwheel = null
  onclick = null
  onmousedown = null
  onmouseup = null
  onmousemove = null
  oninput = null
  onchange = null
  onkeydown = null
  onsubmit = null
  onfocus = null
  onblur = null
  onselect = null
  onkeyup = null
  ondblclick = null
  oncancel = null
  selectionStart = 0
  selectionEnd = 0
  /** Forms share their value and selection with browser components. */
  get value(): string {
    return this.attr('value') ??
      (this.localName == 'textarea' ? this.textContent ?? '' : '')
  }
  set value(text: string) {
    this.setAttribute('value', text)
  }
  /** Whether a check box or radio is on, kept as its attribute, which the
   * painter reads. */
  get checked(): boolean {
    return this.attrs.has('checked')
  }
  set checked(on: boolean) {
    if (on) this.setAttribute('checked', '')
    else this.removeAttribute('checked')
  }
  /** Whether it is hidden, kept as its attribute. */
  get hidden(): boolean {
    return this.attrs.has('hidden')
  }
  set hidden(on: boolean) {
    this.toggleAttribute('hidden', !!on)
  }
  /** Its `data-` attributes, by their names in camel case. */
  get dataset(): Record<string, string | undefined> {
    let named = (k: string | symbol) =>
      'data-' + String(k).replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)
    return new Proxy({}, {
      get: (_, k) => this.attr(named(k)),
      has: (_, k) => this.hasAttribute(named(k)),
      set: (_, k, v) => (this.setAttribute(named(k), v), true),
      deleteProperty: (_, k) => (this.removeAttribute(named(k)), true),
    })
  }
  /** Whether it is a popover standing open (`:popover-open`). */
  popped = false
  /** Open it over the page, closing any other that does not hold it. */
  showPopover() {
    if (this.popped) return
    for (let el of (topOf(this) as TElement).querySelectorAll(OPEN)) {
      if (!el.contains(this)) el.hidePopover()
    }
    this.popped = true
    touch(this)
  }
  hidePopover() {
    if (!this.popped) return
    this.popped = false
    touch(this)
  }
  get ownerDocument(): typeof doc {
    return doc
  }
  /** Take the focus from whatever held it; the painter shows where it is. */
  focus() {
    if (doc.activeElement && doc.activeElement != this) {
      doc.activeElement.blur()
    }
    doc.activeElement = this
    // Text typed over in place takes the caret at its end, where a browser
    // page puts it (a terminal has no selection to put it by).
    if (this.isContentEditable) {
      this.selectionStart = this.selectionEnd = this.textContent.length
    }
    if (this.matches('input,textarea') || this.isContentEditable) {
      this.setAttribute('data-caret', this.selectionStart)
    }
    this.dispatchEvent(new Event('focus'))
    this.dispatchEvent(new Event('focusin', { bubbles: true }))
    touch(this)
  }
  blur() {
    let held = doc.activeElement == this
    if (held) doc.activeElement = null
    this.removeAttribute('data-caret')
    this.dispatchEvent(new Event('blur'))
    if (held) this.dispatchEvent(new Event('focusout', { bubbles: true }))
    touch(this)
  }
  /** Press it, as a primary-button click does: a check box flips and a
   * radio turns on (back again when a listener cancels the click, else
   * telling its `input` and `change`), a submit button submits its form, the
   * one it stands in or names (`form`), a button opens or closes the popover
   * it names (`popovertarget`), a `details`' summary opens or closes it, and
   * a link no listener took is followed (`onNavigate`). */
  click() {
    let mark = this.matches('input') && this.attr('type')
    let was = this.checked
    let group = mark == 'radio' ? radios(this) : []
    let on = group.find((r) => r.checked)
    if (mark == 'checkbox') this.checked = !was
    if (mark == 'radio') {
      for (let r of group) r.checked = false
      this.checked = true
    }
    let e = Object.assign(
      new Event('click', { bubbles: true, cancelable: true }),
      {
        button: 0,
        detail: 0,
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
      },
    )
    let taken = dispatch(this, e)
    if (mark == 'checkbox' || mark == 'radio') {
      if (!taken) {
        this.checked = was
        if (on) on.checked = true
      } else if (this.checked != was) {
        for (let type of ['input', 'change']) {
          dispatch(this, new Event(type, { bubbles: true }))
        }
      }
    }
    if (!taken) return
    let details = this.localName == 'summary' && this.parentNode
    if (details && details.localName == 'details') {
      if (details.hasAttribute('open')) details.removeAttribute('open')
      else details.setAttribute('open', '')
    }
    let named = (k: string) => {
      let id = this.attr(k)
      return id == null ? undefined : byId(topOf(this) as TElement, id)
    }
    let over = this.localName == 'button' && named('popovertarget')
    if (over) {
      let does = this.attr('popovertargetaction') ?? 'toggle'
      if (does == 'hide' || does == 'toggle' && over.popped) over.hidePopover()
      else over.showPopover()
    }
    let owner = named('form')
    let form = submits(this) &&
      (owner === undefined ? this.closest('form') : owner)
    if (form) {
      dispatch(
        form,
        Object.assign(
          new Event('submit', { bubbles: true, cancelable: true }),
          { submitter: this },
        ),
      )
    }
    let href = this.closest('a')?.attr('href') ?? this.attr('data-href')
    if (href) (screens.get(topOf(this) as TElement)?.follow ?? follow)(href)
  }
  /** Keep it in sight: the scroll region around it shows it on the next
   * paint, until another element asks. */
  scrollIntoView() {
    if (revealed == this) return
    revealed?.removeAttribute('reveal')
    revealed = this
    this.setAttribute('reveal', '')
  }
  /** Where the last paint put it, in cells: every cell it or anything inside
   * it painted. Nothing painted, out of a window's sight or hidden, is an
   * empty box at the origin. */
  getBoundingClientRect(): Box & {
    x: number
    y: number
    width: number
    height: number
  } {
    let at: Box | undefined
    let add = (n: TElement) => {
      let b = placed.get(n)
      if (b) at = at ? union(at, b) : b
      for (let k of n.childNodes) if (k instanceof TElement) add(k)
    }
    add(this)
    let { left, top, right, bottom } = at ?? none
    return {
      left,
      top,
      right,
      bottom,
      x: left,
      y: top,
      width: right - left,
      height: bottom - top,
    }
  }
  /** Whether it shows: false where the last paint's sheet hid it or what
   * holds it, true out of a window's sight. */
  checkVisibility(): boolean {
    return !hidden.has(this) && (this.parentNode?.checkVisibility() ?? true)
  }
  setSelectionRange(start: number, end: number) {
    this.selectionStart = start
    this.selectionEnd = end
    if (doc.activeElement == this) this.setAttribute('data-caret', start)
  }
  /** DOM node type, as Preact expects to read it. */
  nodeType = 1
  /** Children in document order. */
  childNodes: TNode[] = []
  /** The element children in document order. */
  get children(): TElement[] {
    return this.childNodes.filter((node) => node instanceof TElement)
  }
  /** Present because Preact writes to it, a custom property through
   * `setProperty`; the painter reads none of it. */
  style: Record<string, unknown> & {
    setProperty: (k: string, v: string) => void
  } = {
    setProperty(k, v) {
      this[k] = v
    },
  }
  get textContent(): string {
    return this.childNodes.map((n) =>
      n instanceof TText ? n.data : (n as TElement).textContent
    ).join('')
  }
  /** Its children become one text node holding `text`, or none. */
  set textContent(text: string) {
    for (let n of this.childNodes) n.parentNode = null
    this.childNodes = []
    if (text) this.appendChild(new TText(text))
    touch(this)
  }
  private markup = ''
  /** The markup it was last given. */
  get innerHTML(): string {
    return this.markup
  }
  /** Its children become what `html` says, parsed as a browser parses it. */
  set innerHTML(html: string) {
    this.textContent = ''
    this.markup = html
    let open: TElement[] = [this]
    let parser = new Parser({
      onopentag: (name, attrs) => {
        let el = new TElement(name)
        for (let [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
        open.push(open.at(-1)!.appendChild(el))
      },
      ontext: (text) => {
        let at = open.at(-1)!
        let last = at.childNodes.at(-1)
        if (last instanceof TText) last.data += text
        else at.appendChild(new TText(text))
      },
      onclosetag: () => void open.pop(),
    })
    parser.end(html)
  }
  getAttribute(k: string): string | null {
    return this.attr(k.toLowerCase()) ?? null
  }
  hasAttribute(k: string): boolean {
    return this.attr(k.toLowerCase()) != null
  }
  get tagName(): string {
    return this.localName.toUpperCase()
  }
  get parentElement(): TElement | null {
    return this.parentNode
  }
  /** `contenteditable`, as a browser's element reads and sets it. */
  get contentEditable(): string {
    return this.attr('contenteditable') ?? 'inherit'
  }
  set contentEditable(v: string) {
    if (v == 'inherit') this.removeAttribute('contenteditable')
    else this.setAttribute('contenteditable', v)
  }
  /** Whether it is typed into in place: its own `contenteditable`, or its
   * parent's. */
  get isContentEditable(): boolean {
    let v = this.attr('contenteditable')
    return v == null || v == 'inherit'
      ? !!this.parentNode?.isContentEditable
      : v != 'false'
  }
  get href(): string {
    return this.attr('href') ?? ''
  }
  get target(): string {
    return this.attr('target') ?? ''
  }
  contains(n: TNode | null): boolean {
    for (; n; n = n.parentNode) if (n == this) return true
    return false
  }
  matches(selector: string): boolean {
    return selector.split(',').some((s) => {
      s = s.trim()
      let m = s.match(/^([\w-]+)?(?:\[([\w-]+)(?:=["']?([^"'\]]+)["']?)?\])?$/)
      if (m && (m[1] || m[2])) {
        return (!m[1] || m[1] == this.localName) &&
          (!m[2] ||
            (m[3] == null ? this.hasAttribute(m[2]) : this.attr(m[2]) == m[3]))
      }
      if (s.startsWith('.')) {
        return this.className.split(' ').includes(s.slice(1))
      }
      if (s.startsWith('#')) return this.attr('id') == s.slice(1)
      if (s == OPEN) return this.popped
      return s == '*'
    })
  }
  closest(selector: string): TElement | null {
    return this.matches(selector)
      ? this
      : this.parentNode?.closest(selector) ?? null
  }
  querySelectorAll(selector: string): TElement[] {
    return this.childNodes.filter((n) => n instanceof TElement).flatMap((n) => {
      let el = n as TElement
      return [
        ...el.matches(selector) ? [el] : [],
        ...el.querySelectorAll(selector),
      ]
    })
  }
  querySelector(selector: string): TElement | null {
    return this.querySelectorAll(selector)[0] ?? null
  }
  dispatchEvent(event: Event): boolean {
    return dispatch(this, event)
  }
  private attrs = new Map<string, string>()
  handlers: Map<string, unknown> = new Map()
  listeners: Map<string, Set<EventListener>> = new Map<
    string,
    Set<EventListener>
  >()
  constructor(public localName: string) {
    super()
  }
  /** The first child, or null. */
  get firstChild(): TNode | null {
    return this.childNodes[0] ?? null
  }
  /** Read one attribute; undefined when unset. */
  attr(k: string): string | undefined {
    return this.attrs.get(k)
  }
  /** The names of the attributes it has, as a browser lists them. */
  getAttributeNames(): string[] {
    return [...this.attrs.keys()]
  }
  /** The class attribute, as Preact names it. */
  get className(): string {
    return this.attrs.get('class') ?? ''
  }
  set className(v: string) {
    this.setAttribute('class', v)
  }
  /** Append a child; it is returned, as a browser returns it. */
  appendChild<N extends TNode>(c: N): N {
    return this.insertBefore(c, null)
  }
  /** Insert a child before `ref`, or at the end when ref is null. */
  insertBefore<N extends TNode>(c: N, ref: TNode | null): N {
    c.parentNode?.removeChild(c)
    let i = ref ? this.childNodes.indexOf(ref) : -1
    this.childNodes.splice(i < 0 ? this.childNodes.length : i, 0, c)
    c.parentNode = this
    touch(this)
    return c
  }
  /** Remove a child and answer it, as React reads back a `script` it makes. */
  removeChild<N extends TNode>(c: N): N {
    let i = this.childNodes.indexOf(c)
    if (i >= 0) this.childNodes.splice(i, 1)
    c.parentNode = null
    touch(this)
    return c
  }
  /** Set an attribute; its name lowercased and its value stringified, as an
   * HTML document does (Preact writes `tabIndex`, a selector reads
   * `[tabindex]`). */
  setAttribute(k: string, v: unknown) {
    this.attrs.set(k.toLowerCase(), String(v))
    touch(this)
  }
  /** Remove an attribute. */
  removeAttribute(k: string) {
    this.attrs.delete(k.toLowerCase())
    touch(this)
  }
  /** Set or remove an attribute that is on or off; answers whether it is on. */
  toggleAttribute(k: string, on: boolean = !this.hasAttribute(k)): boolean {
    if (!on) this.removeAttribute(k)
    else if (!this.hasAttribute(k)) this.setAttribute(k, '')
    return on
  }
  /** Record a listener, until `signal` aborts. Pointer events bubble here;
   * keys go through `screen`. */
  addEventListener(t: string, fn: unknown, o?: unknown) {
    let { signal } = (o || {}) as { signal?: AbortSignal }
    if (signal?.aborted) return
    signal?.addEventListener('abort', () => this.removeEventListener(t, fn))
    let set = this.listeners.get(t) ?? new Set<EventListener>()
    set.add(fn as EventListener)
    this.listeners.set(t, set)
    this.handlers.set(t, (e: Event) => {
      let consumed = false
      for (let handler of [...this.listeners.get(t) ?? []].reverse()) {
        if (
          (handler as unknown as (e: Event) => unknown).call(this, e) === true
        ) consumed = true
        if (e.cancelBubble) break
      }
      return consumed
    })
  }
  /** Forget a listener. */
  removeEventListener(t: string, fn?: unknown) {
    if (fn) this.listeners.get(t)?.delete(fn as EventListener)
    else this.listeners.delete(t)
    if (!this.listeners.get(t)?.size) this.handlers.delete(t)
  }
}

// The radios a radio turns off when it turns on: those of its name in its
// form, or under the same root when it has none.
let radios = (el: TElement): TElement[] => {
  let name = el.attr('name')
  if (!name) return [el]
  let top: TElement = el
  while (top.parentNode && top.localName != 'form') top = top.parentNode
  return top.querySelectorAll('input')
    .filter((r) => r.attr('type') == 'radio' && r.attr('name') == name)
}

// Whether pressing it submits its form, as a browser's button does.
let submits = (el: TElement) =>
  el.attr('disabled') == null && (
    el.localName == 'button' && (el.attr('type') ?? 'submit') == 'submit' ||
    el.matches('input') && el.attr('type') == 'submit'
  )

/** Deliver DOM events through capture, target, bubble and the host window. */
export let dispatch = (target: TElement, event: Event): boolean => {
  Object.defineProperty(event, 'target', { value: target, configurable: true })
  let path: TElement[] = []
  for (let n: TElement | null = target; n; n = n.parentNode) path.push(n)
  let call = (node: TElement, capture = false) => {
    Object.defineProperty(event, 'currentTarget', {
      value: node,
      configurable: true,
    })
    let handler = node.handlers.get(event.type + (capture ? 'Capture' : ''))
    if (typeof handler == 'function') handler.call(node, event)
  }
  for (let n of [...path].reverse()) {
    call(n, true)
    if (event.cancelBubble) return !event.defaultPrevented
  }
  for (let n of path) {
    call(n)
    if (event.cancelBubble) return !event.defaultPrevented
  }
  Object.defineProperty(event, 'currentTarget', {
    value: null,
    configurable: true,
  })
  globalThis.dispatchEvent(event)
  return !event.defaultPrevented
}

let byId = (el: TElement, id: string): TElement | null => {
  if (el.attr('id') == id) return el
  for (let c of el.childNodes) {
    let found = c instanceof TElement ? byId(c, id) : null
    if (found) return found
  }
  return null
}

/** The document Preact reaches for globally, over these node types. */
export let doc: {
  createElement: (t: string) => TElement
  createElementNS: (ns: string, t: string) => TElement
  createTextNode: (d: string) => TText
  activeElement: TElement | null
  addEventListener: typeof globalThis.addEventListener
  removeEventListener: typeof globalThis.removeEventListener
  getSelection: () => null
  querySelector: (s: string) => null
  getElementById: (id: string) => TElement | null
} = {
  createElement: (t: string): TElement => new TElement(t),
  createElementNS: (_ns: string, t: string): TElement => new TElement(t),
  createTextNode: (d: string): TText => new TText(d),
  activeElement: null as TElement | null,
  addEventListener: globalThis.addEventListener.bind(globalThis),
  removeEventListener: globalThis.removeEventListener.bind(globalThis),
  getSelection: () => null,
  querySelector: (_s: string) => null,
  getElementById: (id: string) => {
    for (let root of [...screens.keys()].reverse()) {
      let found = byId(root, id)
      if (found) return found
    }
    return null
  },
}

// What `globalThis` held before the first screen, put back after the last, so
// screens may come down in any order.
let NAMES = ['Element', 'HTMLElement', 'document'] as const
let prior: (PropertyDescriptor | undefined)[] = []

/** Install that document, returning a fresh render root and the restore. A
 * process may hold several screens at once, each with its `own` paint. */
export let install = (own: Own = {}): { root: TElement; free: () => void } => {
  if (!screens.size) {
    prior = NAMES.map((n) => Object.getOwnPropertyDescriptor(globalThis, n))
  }
  for (let name of NAMES) {
    Object.defineProperty(globalThis, name, {
      value: name == 'document' ? doc : TElement,
      configurable: true,
    })
  }
  let root = new TElement('root')
  screens.set(root, own)
  return {
    root,
    free: () => {
      if (!screens.delete(root)) return
      // The tree is gone, and with it whatever in it held the focus.
      let held = doc.activeElement
      if (held && (!screens.size || topOf(held) == root)) {
        doc.activeElement = null
      }
      if (screens.size) return
      NAMES.forEach((name, i) => {
        if (prior[i]) Object.defineProperty(globalThis, name, prior[i])
        else Reflect.deleteProperty(globalThis, name)
      })
    },
  }
}
