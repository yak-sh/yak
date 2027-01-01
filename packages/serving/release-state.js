let controls =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"])'
let skip = new Set(['hidden', 'submit', 'button', 'reset', 'image'])
let sensitive = (el) =>
  el.type == 'password' || el.type == 'file' ||
  !!el.hasAttribute?.('data-sensitive')

let fields = (doc) => {
  let seen = new Map()
  return [...doc.querySelectorAll?.(controls) ?? []].flatMap((el) => {
    if (skip.has(el.type)) return []
    let name = el.id || el.getAttribute('data-copy') ||
      [el.form?.id || el.form?.name, el.name, el.localName, el.type].join(':')
    let n = (seen.get(name) ?? 0) + 1
    seen.set(name, n)
    return [[JSON.stringify([name, n]), el]]
  })
}

let value = (el) => {
  if (el.hasAttribute('contenteditable')) return el.textContent
  if (el.multiple && el.options) {
    return [...el.options].filter((o) => o.selected).map((o) => o.value)
  }
  if (el.type == 'checkbox' || el.type == 'radio') return el.checked
  return el.value
}

let set = (el, v) => {
  if (JSON.stringify(value(el)) == JSON.stringify(v)) return
  if (el.hasAttribute('contenteditable')) el.textContent = v
  else if (el.multiple && el.options && Array.isArray(v)) {
    for (let option of el.options) option.selected = v.includes(option.value)
  } else if (typeof v == 'boolean') el.checked = v
  else if (el.type != 'file') el.value = v
}

let selection = (el) =>
  typeof el?.selectionStart == 'number'
    ? [el.selectionStart, el.selectionEnd, el.selectionDirection]
    : null

let focus = (el, range) => {
  if (!el) return
  if (el.ownerDocument.activeElement != el) el.focus({ preventScroll: true })
  if (range) el.setSelectionRange?.(...range)
}

let scroll = (win, x, y) => {
  if (win.scrollX != x || win.scrollY != y) {
    win.scrollTo?.({ left: x, top: y, behavior: 'instant' })
  }
}

let overlays = (doc) =>
  [...doc.querySelectorAll(
    'dialog[open], details[open], [popover], [aria-modal="true"]:not([hidden])',
  )].filter((el) =>
    !el.hasAttribute('popover') ||
    doc.defaultView?.CSS?.supports('selector(:popover-open)') &&
      el.matches(':popover-open')
  )

// What the platform's scripts put on the page, which no release's HTML holds:
// each element marks itself as it is made, so a new one needs no line here.
let owned = '#yak-release, [data-yak-preserve]'
// A snippet showing the person's draft (edit-mode.ts) keeps their words.
let drafted = '[data-yak-changed]'
let retain = (node, into) => {
  for (let el = node; el; el = el.parentElement) into.add(el)
}

/** Protect live editing and overlays from markup replacement. When a new
 * document drops a field, keep its containing nodes so its value stays reachable. */
export let withPageState = (win, next, morph) => {
  let doc = win.document
  let active = doc.activeElement
  let range = selection(active)
  let { scrollX, scrollY } = win
  let typed = fields(doc).map(([key, el]) => [key, el, value(el)])
  let incoming = new Map(fields(next))
  let open = overlays(doc)
  let scrolled = [...doc.querySelectorAll('*')].flatMap((el) =>
    el.scrollLeft || el.scrollTop ? [[el, el.scrollLeft, el.scrollTop]] : []
  )
  let kept = new Set([...open, ...doc.querySelectorAll(owned)])
  let anchored = new Set()
  for (let [, el] of typed) kept.add(el)
  for (let el of kept) retain(el, anchored)
  if (active && active != doc.body) retain(active, anchored)
  let missing = new Set(
    typed.filter(([key]) => !incoming.has(key)).map(([, el]) => el),
  )
  morph({
    beforeNodeRemoved: (node) => !anchored.has(node),
    beforeNodeMorphed: (node) =>
      !node.matches?.(owned) && !node.matches?.(drafted) &&
      !open.includes(node) && !missing.has(node) &&
      !node.hasAttribute?.('contenteditable') &&
      !(sensitive(node) && node.value),
    // The root's `data-yak-*` are the running scripts' own, edit mode's among
    // them, and stay where the new page says nothing of them.
    beforeAttributeUpdated: (attr, el, change) =>
      !(el.hasAttribute('contenteditable') && attr == 'contenteditable') &&
      !(change == 'remove' && el == doc.documentElement &&
        attr.startsWith('data-yak-')),
  })
  let now = new Map(fields(doc))
  for (let [key, el, v] of typed) {
    if (!sensitive(el) && !el.hasAttribute('contenteditable')) {
      let target = el.isConnected ? el : now.get(key)
      if (target) set(target, v)
    }
  }
  focus(active?.isConnected ? active : null, range)
  for (let [el, x, y] of scrolled) el.scrollTo?.(x, y)
  scroll(win, scrollX, scrollY)
}

/** Keep a tab's fields and position across a requested reload. Preview
 * pages have an opaque origin and use window.name in place of sessionStorage. */
export let reloadState = (win, at) => {
  let doc = win.document
  let url = new URL(win.location.href)
  let key = `yak-draft:${url.pathname}${url.search}:${at.pathname}:`
  let opaque = win.origin == 'null'
  let unmatched = new Map()
  let put = (value) => {
    if (opaque) {
      win.name = key + value
      return
    }
    try {
      win.sessionStorage.setItem(key, value)
    } catch {
      win.name = key + value
    }
  }
  let take = () => {
    let value
    if (!opaque) {
      try {
        value = win.sessionStorage.getItem(key)
        if (value != null) win.sessionStorage.removeItem(key)
      } catch { /* a preview can have no tab storage */ }
    }
    if (value == null && win.name?.startsWith(key)) {
      value = win.name.slice(key.length)
      win.name = ''
    }
    try {
      return value && JSON.parse(value)
    } catch {
      return null
    }
  }
  let restore = () => {
    let held = take()
    if (!held) return
    let now = new Map(fields(doc))
    for (let [id, value] of held.fields) {
      let el = now.get(id)
      if (el && !sensitive(el)) set(el, value)
      else unmatched.set(id, value)
    }
    if (unmatched.size) put(JSON.stringify({ fields: [...unmatched] }))
    focus(now.get(held.active), held.range)
    if (held.x != null && held.y != null) scroll(win, held.x, held.y)
  }
  if (doc.readyState == 'complete') restore()
  else win.addEventListener('load', restore, { once: true })
  return () => {
    let all = fields(doc)
    if (all.some(([, el]) => sensitive(el) && el.value)) return false
    put(JSON.stringify({
      x: win.scrollX,
      y: win.scrollY,
      active: all.find(([, el]) => el == doc.activeElement)?.[0],
      range: selection(doc.activeElement),
      fields: [
        ...new Map([
          ...unmatched,
          ...all.filter(([, el]) => !sensitive(el)).map((
            [id, el],
          ) => [id, value(el)]),
        ]),
      ],
    }))
    return true
  }
}
