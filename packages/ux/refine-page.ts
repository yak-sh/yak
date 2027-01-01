/** Lists refined on a server's page: each `RefineForm` (./Refine.ts) is taken
 * over where it stands, its choice kept in the page's address. A list the
 * server answers is asked again in place; rows already on the page are
 * matched and ordered where they are.
 * @module
 */
import { type Clock, system } from '@yaks/fp'
import { prepare } from '@yaks/fts/terms'
import type { Bundle } from '@yaks/graph'
import { filter } from '@yaks/match'
import { hydrate, render } from '@yaks/react/draw'
import { PAGE, SHOWN, visit } from '@yaks/ui/navigate'
import {
  type Refined,
  refinedAt,
  refinedOf,
  refineOf,
  type RefineView,
} from './Refine.ts'
import { asked, type Names, wordsOf } from './refining.ts'

let ROOT = '[data-refine]'

/** The address of a list refined so, from its page's own. */
export let refinedTo = (at: URL, view: RefineView, state: Refined): URL => {
  let to = new URL(view.action ?? at, at)
  for (let [k, v] of view.action ? at.searchParams : []) {
    to.searchParams.set(k, v)
  }
  for (let k of ['q', 'sort', 'after']) to.searchParams.delete(k)
  if (state.q) to.searchParams.set('q', state.q)
  if (state.sort && state.sort != view.orders?.[0]?.key) {
    to.searchParams.set('sort', state.sort)
  }
  return to
}

let textOf = (node: Node): string =>
  node.nodeType == 3
    ? node.textContent ?? ''
    : Array.from(node.childNodes, textOf).join(' ')

let propOf = (heading: string) => {
  let said = heading.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
  return /^[a-z]/.test(said) ? said : `in_${said}`
}
// A cell as a value: a count, an amount or a duration is its number.
let valueOf = (said: string) => {
  let n = /^\$?([\d,]+(\.\d+)?)( ms|%)?$/.exec(said)
  return n ? Number(n[1].replaceAll(',', '')) : said
}
// A table's sort values hold times as milliseconds.
let timed = (v: unknown) =>
  typeof v == 'number' && v > 1e12 ? new Date(v).toISOString() : v

/** What a drawn row carries: what it says it does, or a table row's cells
 * under their headings, as `row{}`. `names` hears each heading. */
export let rowOf = (el: HTMLElement, names: Names = {}): Bundle => {
  let entity = { eid: '' }
  if (el.dataset.row) return { entity, ...JSON.parse(el.dataset.row) }
  let heads = [
    ...el.closest('table, .Table')
      ?.querySelectorAll('thead th, .Table_Heading') ?? [],
  ]
    .map((th) => (th.querySelector('button') ?? th).childNodes[0])
    .map((n) => n?.textContent?.trim() ?? '')
  if (!heads.length) return { entity }
  let cells: unknown[] = el.dataset.sortValues
    ? JSON.parse(el.dataset.sortValues).map(timed)
    : [...el.children].map((c) => valueOf(textOf(c).trim()))
  // Every table row is a `row`, so being one is no condition to suggest.
  names.row = ''
  let row: Record<string, unknown> = {}
  heads.forEach((head, i) => {
    if (!head || cells[i] == null || cells[i] === '—') return
    let prop = propOf(head)
    names[`row.${prop}`] = head
    row[prop] = cells[i]
  })
  return { entity, row }
}

let read = (row: Bundle, path: string): unknown => {
  let [comp, prop] = path.split('.')
  return (row[comp] as Record<string, unknown> | undefined)?.[prop]
}
// Missing values last, either way; text without regard to case.
let compared = (by: string) => {
  let path = by.replace(/^-/, '')
  let sign = by == path ? 1 : -1
  return (a: Bundle, b: Bundle) => {
    let x = read(a, path), y = read(b, path)
    return x == null || y == null
      ? Number(x == null) - Number(y == null)
      : sign * (typeof x == 'number' && typeof y == 'number'
        ? x - y
        : String(x).localeCompare(String(y)))
  }
}

// Where each row stood when first seen, so rows an order says nothing of keep
// the page's own order whatever order came before.
let stood = new WeakMap<Element, number>()
let seen = 0

/** Which of `rows` meet every condition of `q`; its words are not read. */
export let meeting = (q: string, rows: Bundle[]): Bundle[] => {
  let { conditions } = asked(q)
  if (!conditions.length || !rows.length) return rows
  let words = wordsOf(rows)
  let tests = conditions.map((c) => filter(c, words))
  return rows.filter((r) => tests.every((t) => t(r)))
}

/** Show and order the rows of a page as `state` asks, and say what the field
 * should: nothing matches, or a condition these rows cannot answer. */
export let narrow = (
  root: HTMLElement,
  view: RefineView,
  { q = '', sort }: Refined,
  names: Names = {},
): { rows: Bundle[]; status: string } => {
  let drawn = [...root.querySelectorAll<HTMLElement>(view.items!)]
    .map((el) => ({ el, row: rowOf(el, names) }))
  for (let { el } of drawn) if (!stood.has(el)) stood.set(el, seen++)
  let rows = drawn.map((d) => d.row)
  let status = ''
  let met: Set<Bundle>
  try {
    met = new Set(meeting(q, rows))
  } catch (error) {
    met = new Set()
    status = error instanceof Error
      ? error.message.split('\n')[0]
      : 'No matches.'
  }
  let { matches } = prepare(asked(q).words)
  let found = false
  root.toggleAttribute('data-searching', !!q)
  for (let { el, row } of drawn) {
    let hit = !q || met.has(row) && matches(textOf(el))
    if (el.hidden == hit) el.hidden = !hit
    found ||= hit
  }
  for (
    let group of view.groups
      ? root.querySelectorAll<HTMLElement>(view.groups)
      : []
  ) {
    let its = [...group.querySelectorAll<HTMLElement>(view.items!)]
    group.hidden = !!q && its.every((el) => el.hidden)
  }
  let order = view.orders?.find((o) => o.key == sort) ?? view.orders?.[0]
  if (order) {
    let compare = compared(order.by)
    let lists = new Map<HTMLElement, typeof drawn>()
    for (let d of drawn) {
      let parent = d.el.parentElement!
      lists.set(parent, [...lists.get(parent) ?? [], d])
    }
    for (let [parent, its] of lists) {
      let sorted = its.toSorted((a, b) =>
        compare(a.row, b.row) || stood.get(a.el)! - stood.get(b.el)!
      )
      if (sorted.every((d, i) => d == its[i])) continue
      // Hold the rows' place among whatever else their parent draws.
      let end = its.at(-1)!.el.nextSibling
      for (let { el } of sorted) parent.insertBefore(el, end)
    }
  }
  return { rows, status: status || (q && !found ? 'No matches.' : '') }
}

type Bound = { sync: () => void; close: () => void }

let bind = (root: HTMLElement, after: Clock['after']): Bound => {
  let doc = root.ownerDocument
  let win = doc.defaultView!
  let view = JSON.parse(root.dataset.refine!) as RefineView
  let here = () => new URL(win.location.href)
  let state = refinedAt(here().searchParams)
  let rows: Bundle[] = [], status = '', names = { ...view.names }
  let suggested: Bundle[] = []
  let drawing = 0
  let asking: AbortController | undefined
  let stop: (() => void) | undefined
  let reading: Promise<void> | undefined

  let among = () => {
    try {
      suggested = meeting(state.q ?? '', rows)
    } catch { // a condition these rows do not know; the server answers it
      suggested = rows
    }
  }
  let node = () =>
    refineOf(
      view,
      state,
      {
        key: drawing,
        rows: suggested,
        names,
        status,
        onChange,
        onReach: reach,
      } as Parameters<typeof refineOf>[2],
    )
  let paint = () => render(node(), root)
  let onPage = () => {
    if (!view.items) return
    let shown = narrow(
      doc.getElementById('content') ?? doc.body,
      view,
      state,
      names,
    )
    rows = shown.rows
    status = shown.status
  }
  let reach = () => {
    if (!view.from || reading) return
    reading = win.fetch(view.from).then(async (answer) => {
      if (!answer.ok) throw new Error(`${view.from}: HTTP ${answer.status}`)
      rows = await answer.json() as Bundle[]
      among()
      if (root.isConnected) paint()
    }).catch((error) => {
      // The field still searches; the next reach asks again.
      reading = undefined
      if (root.isConnected) win.reportError?.(error)
    })
  }
  let go = async (wanted: Refined) => {
    let request = asking = new AbortController()
    root.setAttribute('aria-busy', 'true')
    let result = await visit(
      doc,
      refinedTo(here(), view, wanted),
      () => root.isConnected && state == wanted,
      () => null,
      (page) => !!page.getElementById(root.id),
      { replace: request.signal },
    )
    if (request.signal.aborted || state != wanted) return
    root.removeAttribute('aria-busy')
    if (result == 'opened' || result == 'superseded') return
    status = 'The list could not be read. Try again.'
    paint()
    win.reportError?.(new Error(`Refine ${view.list}: ${result}`))
  }
  let onChange = (b: Bundle) => {
    let was = state
    state = refinedOf(b)
    status = ''
    stop?.()
    asking?.abort()
    if (view.items) {
      onPage()
      win.history.replaceState(
        win.history.state,
        '',
        refinedTo(here(), view, state),
      )
    } else {
      // Typing waits for a pause; a pill or an order is asked for at once.
      let typing = was.sort == state.sort &&
        asked(was.q ?? '').conditions.length ==
          asked(state.q ?? '').conditions.length
      let wanted = state
      stop = after(typing && state.q ? 200 : 0, () => void go(wanted))
    }
    among()
    paint()
  }
  onPage()
  among()
  hydrate(refineOf(view, state, { key: drawing } as object), root)
  paint()
  root.addEventListener('pointerover', reach, { once: true })
  return {
    sync: () => {
      let now = refinedAt(here().searchParams)
      if ((now.q ?? '') != (state.q ?? '') || now.sort != state.sort) {
        // Its own request is still out: what was typed since stands.
        if (root.hasAttribute('aria-busy')) return
        state = now
        drawing++
      }
      onPage()
      among()
      paint()
    },
    close: () => {
      stop?.()
      asking?.abort()
      render(null, root)
    },
  }
}

/** Take over every `RefineForm` of a document, and those later pages bring. */
export let refines = (
  doc: Document,
  after: Clock['after'] = system.after,
): void => {
  let bound = new Map<HTMLElement, Bound>()
  let each = () => {
    for (let [root, b] of bound) {
      if (root.isConnected) continue
      bound.delete(root)
      b.close()
    }
    for (let root of doc.querySelectorAll<HTMLElement>(ROOT)) {
      let b = bound.get(root)
      if (b) b.sync()
      else bound.set(root, bind(root, after))
    }
  }
  each()
  doc.addEventListener(PAGE, each)
  doc.addEventListener(SHOWN, each)
}
