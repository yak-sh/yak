/**
 * How the kit's Select (@yaks/ui `Select`) behaves: a list of choices opened
 * from its box, walked with the arrow keys, Home and End, found by typing
 * the start of a choice's words, picked with Enter, Space or a click, and
 * shut with Escape, which gives the focus back to the box.
 *
 * A Select holding a native `<select>` keeps it as the control: a form sends
 * its value, a script reads it and hears its `change`, and a screen reader
 * names it. Under a fine pointer {@link selecting} opens the kit's list in
 * place of the browser's own, and a pick sets the select's value and fires
 * `input` and `change` as a browser's pick does. A phone keeps the browser's
 * own sheet, which opens on a tap. A Select whose choices are links (a
 * `Select.Fold`, as the space switcher is) opens as its `details` does and
 * is walked the same way; its links go where they say.
 *
 * ```ts
 * import { step, typed } from '@yaks/ux/select'
 * import { equal } from '@yaks/testing'
 *
 * equal(step(3, 0, 'ArrowDown'), 1)
 * equal(step(3, 2, 'ArrowDown'), 2)
 * equal(step(3, 1, 'Home'), 0)
 * equal(step(3, 0, 'x'), undefined)
 * let words = ['Recent', 'Name', 'Newest']
 * equal(typed(words, 0, 'n'), 1)
 * equal(typed(words, 1, 'n'), 2)
 * equal(typed(words, 1, 'ne'), 2)
 * equal(typed(words, 0, 'z'), undefined)
 * ```
 *
 * @module
 */
import { place } from '@yaks/ui/placement'

/** Where a key moves the active one of `n` choices from `at`, or undefined
 * for a key that does not move it. */
export let step = (n: number, at: number, key: string): number | undefined => {
  let last = n - 1
  let to = key == 'ArrowDown'
    ? at + 1
    : key == 'ArrowUp'
    ? at - 1
    : key == 'Home' || key == 'PageUp' && at - 10 < 0
    ? 0
    : key == 'End' || key == 'PageDown' && at + 10 > last
    ? last
    : key == 'PageUp'
    ? at - 10
    : key == 'PageDown'
    ? at + 10
    : undefined
  return to == undefined || n == 0 ? undefined : Math.max(0, Math.min(to, last))
}

/** The choice of `words` that typing `said` finds from `at` (-1 for none):
 * the next one starting with it, after `at` when `said` is one letter, so
 * pressing a letter again walks the choices it starts; or at `at` itself,
 * so a word typed on goes on matching the one it found. */
export let typed = (
  words: string[],
  at: number,
  said: string,
): number | undefined => {
  let s = said.toLowerCase()
  let again = [...s].every((c) => c == s[0])
  let start = again ? at + 1 : Math.max(at, 0)
  for (let i = 0; i < words.length; i++) {
    let k = (start + i) % words.length
    if (words[k].trim().toLowerCase().startsWith(again ? s[0] : s)) return k
  }
  return undefined
}

// How long typed letters keep adding to one search, in ms.
let PAUSE = 700

/** A choice drawn as an identity, as the space switcher lists a space: its
 * logo (`data-logo`) or else its first letter, its words, and a note
 * (`data-note`), for an option that carries either. */
let identity = (
  doc: Document,
  words: string,
  logo?: string,
  note?: string,
): HTMLElement => {
  let make = (tag: string, cls: string, text?: string) => {
    let el = doc.createElement(tag)
    el.className = cls
    if (text != null) el.textContent = text
    return el
  }
  let row = make('div', 'Identity')
  let avatar = logo
    ? Object.assign(make('img', 'Identity_Avatar Identity_Avatar-small'), {
      src: logo,
      alt: '',
    })
    : make(
      'span',
      'Identity_Avatar Identity_Avatar-small',
      words.trim().charAt(0).toUpperCase(),
    )
  avatar.setAttribute('aria-hidden', 'true')
  let text = make('span', 'Identity_Text')
  text.append(make('b', 'Identity_Name', words))
  if (note) text.append(make('small', 'Identity_Note', note))
  row.append(avatar, text)
  return row
}

/** The class of the native select inside a Select, which the binder opens
 * the kit's list for. */
export let NATIVE = 'Select_Native'

/** The class of a Select's list of choices. */
export let LIST = 'Select_List'

type Walk = {
  list: HTMLElement
  options: () => HTMLElement[]
  pick: (option: HTMLElement) => void
  shut: () => void
}

let bound = new WeakSet<Document>()

/** Binds every Select in `doc`, and every one drawn into it later. Binding
 * a document twice binds it once. */
export let selecting = (doc: Document): void => {
  if (bound.has(doc)) return
  bound.add(doc)
  let view = doc.defaultView
  // The page's own events, as a browser's pick fires them.
  let Ev = view?.Event ?? Event
  let coarse = () => Boolean(view?.matchMedia?.('(pointer: coarse)').matches)
  let open: (Walk & { select?: HTMLSelectElement }) | undefined
  let said = '', at = 0

  let options = (list: HTMLElement) =>
    [...list.querySelectorAll<HTMLElement>('[role=option]')].filter((o) =>
      o.getAttribute('aria-disabled') != 'true'
    )
  let activate = (walk: Walk, option?: HTMLElement) => {
    if (!option) return
    for (let o of walk.options()) {
      o.tabIndex = o == option ? 0 : -1
    }
    option.focus()
    option.scrollIntoView?.({ block: 'nearest' })
  }
  // A key in an open list: walk it, find by typing, pick, or shut it. From
  // outside its choices (the fold's summary) Down finds the first and Up
  // the last.
  let key = (walk: Walk, e: KeyboardEvent) => {
    let all = walk.options()
    let here = all.indexOf(doc.activeElement as HTMLElement)
    let searching = Date.now() - at < PAUSE
    if (e.key == 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      return walk.shut()
    }
    if (e.key == 'Tab') return walk.shut()
    if (e.key == 'Enter' || e.key == ' ' && !searching) {
      if (here < 0) return
      e.preventDefault()
      return walk.pick(all[here])
    }
    let from = here < 0 && e.key == 'ArrowUp' ? all.length : here
    let to = step(all.length, from, e.key)
    if (to == undefined && e.key.length == 1 && !e.ctrlKey && !e.metaKey) {
      said = searching ? said + e.key : e.key
      at = Date.now()
      to = typed(all.map((o) => o.textContent ?? ''), here, said)
    }
    if (to == undefined) return
    e.preventDefault()
    activate(walk, all[to])
  }
  let walkOf = (menu: HTMLElement): Walk => ({
    list: menu,
    options: () => options(menu),
    pick: (o) => o.click(),
    shut: () => shut(true),
  })

  // The kit's list for a native select, drawn from its options.
  let list = (select: HTMLSelectElement) => {
    let menu = doc.createElement('div')
    menu.className = `Menu Surface_Raised Menu-popover ${LIST}`
    menu.setAttribute('popover', 'manual')
    menu.setAttribute('role', 'listbox')
    let label = select.getAttribute('aria-label') ??
      (select.labels?.[0] ??
        [...doc.querySelectorAll('label[for]')].find((l) =>
          l.getAttribute('for') == select.id
        ) ??
        select.closest('label'))?.textContent?.trim()
    if (label) menu.setAttribute('aria-label', label)
    let rows = doc.createElement('div')
    rows.className = 'Menu_List'
    let all = [...select.querySelectorAll('option')]
    let row = (o: HTMLOptionElement) => {
      let item = doc.createElement('div')
      item.className = 'Menu_Item Select_Option'
      item.setAttribute('role', 'option')
      item.tabIndex = -1
      item.dataset.index = String(all.indexOf(o))
      let chosen = o.selected ?? o.value == select.value
      item.setAttribute('aria-selected', String(chosen))
      if (o.disabled ?? o.hasAttribute('disabled')) {
        item.setAttribute('aria-disabled', 'true')
      }
      let words = o.label || o.textContent || ''
      let { logo, note } = o.dataset
      if (logo == null && note == null) item.textContent = words
      else item.append(identity(doc, words, logo, note))
      return item
    }
    for (let kid of select.children) {
      if (kid.localName == 'optgroup') {
        let group = kid as HTMLOptGroupElement
        let ask = doc.createElement('p')
        ask.className = 'Menu_Ask'
        ask.textContent = group.label
        rows.append(
          ask,
          ...[...group.children].map((o) => row(o as HTMLOptionElement)),
        )
      } else if (kid.localName == 'option') {
        rows.append(row(kid as HTMLOptionElement))
      }
    }
    menu.append(rows)
    return menu
  }

  let shut = (focus: boolean) => {
    let was = open
    if (!was) return
    open = undefined
    if (was.select) {
      was.list.hidePopover?.()
      was.list.remove()
      was.select.closest('.Select')?.removeAttribute('data-open')
      if (focus) was.select.focus()
    } else {
      let fold = was.list.closest('details')
      if (fold) fold.open = false
      if (focus) fold?.querySelector<HTMLElement>('summary')?.focus()
    }
  }
  let position = () => {
    if (!open?.select) return
    let box = open.select.closest('.Select') ?? open.select
    let rect = box.getBoundingClientRect()
    open.list.style.minWidth = `${rect.width}px`
    place(open.list, rect, 'below')
  }

  let show = (select: HTMLSelectElement) => {
    if (select.disabled || open?.select == select) return
    shut(false)
    let menu = list(select)
    let box = select.closest('.Select') ?? select
    box.setAttribute('data-open', '')
    box.append(menu)
    let walk = {
      list: menu,
      select,
      options: () => options(menu),
      pick: (o: HTMLElement) => {
        let value = select.querySelectorAll('option')[Number(o.dataset.index)]
          ?.value
        let changed = value != undefined && select.value != value
        if (changed) select.value = value
        shut(true)
        if (!changed) return
        select.dispatchEvent(new Ev('input', { bubbles: true }))
        select.dispatchEvent(new Ev('change', { bubbles: true }))
      },
      shut: () => shut(true),
    }
    open = walk
    menu.addEventListener('keydown', (e) => key(walk, e))
    menu.addEventListener('click', (e) => {
      let o = (e.target as Element).closest<HTMLElement>('[role=option]')
      if (o && o.getAttribute('aria-disabled') != 'true') walk.pick(o)
    })
    menu.addEventListener('pointermove', (e) => {
      let o = (e.target as Element).closest<HTMLElement>('[role=option]')
      if (o && o != doc.activeElement) activate(walk, o)
    })
    menu.showPopover?.()
    position()
    let all = walk.options()
    activate(
      walk,
      all.find((o) => o.getAttribute('aria-selected') == 'true') ?? all[0],
    )
  }

  // A press or a key on a native select opens the kit's list, under a fine
  // pointer; a phone keeps the browser's own.
  let native = (e: Event) =>
    (e.target as Element | null)?.closest?.(`select.${NATIVE}`) as
      | HTMLSelectElement
      | null
      | undefined
  doc.addEventListener('mousedown', (e) => {
    let select = native(e)
    if (!select || e.button != 0 || coarse()) return
    e.preventDefault()
    select.focus()
    if (open?.select == select) shut(true)
    else show(select)
  })
  doc.addEventListener('keydown', (e) => {
    let select = native(e)
    if (select && !coarse() && !open) {
      let opens = e.key == 'Enter' || e.key == ' ' || e.key == 'F4' ||
        e.key == 'ArrowDown' || e.key == 'ArrowUp'
      if (opens && !e.ctrlKey && !e.metaKey) {
        e.preventDefault()
        show(select)
      }
      return
    }
    // A fold's list, walked as the native one is; Down or Up on its
    // summary opens it.
    let fold = (e.target as Element | null)?.closest?.('details')
    let menu = fold?.querySelector<HTMLElement>(`:scope > .${LIST}`)
    if (!fold || !menu || open?.select) return
    let onSummary = (e.target as Element).localName == 'summary'
    if (!fold.open) {
      if (onSummary && (e.key == 'ArrowDown' || e.key == 'ArrowUp')) {
        e.preventDefault()
        fold.open = true
      }
      return
    }
    if (onSummary && (e.key == ' ' || e.key == 'Enter')) return
    if (open?.list != menu) open = walkOf(menu)
    key(open, e)
  })
  // A fold opened: its list takes the focus on the chosen one, or the
  // first, when the keyboard opened it; a pointer's press leaves the focus.
  doc.addEventListener('toggle', (e) => {
    let fold = e.target as HTMLDetailsElement
    let menu = fold.querySelector?.(`:scope > .${LIST}`) as HTMLElement | null
    if (!menu) return
    if (!fold.open) {
      if (open?.list == menu) open = undefined
      return
    }
    let walk = open = walkOf(menu)
    let all = walk.options()
    if (fold.querySelector(':scope > summary:focus-visible')) {
      activate(
        walk,
        all.find((o) =>
          o.getAttribute('aria-selected') == 'true' ||
          o.getAttribute('aria-current') == 'true'
        ) ?? all[0],
      )
    }
  }, true)
  // A press elsewhere, or the focus going elsewhere, shuts a native's list.
  let away = (e: Event) => {
    if (!open?.select) return
    let box = open.select.closest('.Select') ?? open.select
    if (!box.contains(e.target as Node)) shut(false)
  }
  doc.addEventListener('mousedown', away, true)
  doc.addEventListener('focusin', away)
  view?.addEventListener('resize', position)
  view?.addEventListener('scroll', (e) => {
    if (open?.select && !open.list.contains(e.target as Node)) position()
  }, { capture: true, passive: true })
}
