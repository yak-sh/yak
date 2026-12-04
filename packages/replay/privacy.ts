// What a recorder never records, as pure functions a page runs before it
// loads anything else (./start.ts) and as it records (./record.ts). It
// imports nothing, so the gate that asks it stays a few hundred bytes, and a
// page's head can name the door without loading the rest of the package.

/** Where a page's recorder posts its chunks. */
export let DOOR = '/api/replay'

/** What a site tells its pages' recorder about privacy. */
export type Privacy = {
  /** where text is shown as written, a selector; nowhere when absent */
  show?: string
  /** what is recorded as an empty box of its size, a selector */
  block?: string
  /** paths, by prefix, never recorded */
  skip?: string[]
}

/** What the recorder hides whole, whatever a site adds: anything marked
 * `data-replay-block`, and the values a form keeps out of sight. */
export let BLOCKED = '[data-replay-block], input[type="hidden"]'

/** Text a person types, masked even where text is shown. */
export let TYPED =
  '[contenteditable]:not([contenteditable="false"]), [data-replay-mask]'

/**
 * What a text node is recorded as: as written inside `show`, unless it is in
 * something editable; `*` for every other character that is not a space.
 *
 * ```ts
 * import { parseHTML } from 'linkedom'
 * import { equal } from '@yaks/testing'
 * let { document } = parseHTML('<main class="Public"><p>Hi</p></main><p>Ada</p>')
 * let mask = masking('.Public')
 * let [kept, hidden] = document.querySelectorAll('p')
 * equal(mask('Hi', kept), 'Hi')
 * equal(mask('Ada Lovelace', hidden), '*** ********')
 * ```
 */
export let masking =
  (show?: string) => (text: string, at: Element | null): string =>
    shows(show, at) ? text : text.replace(/\S/g, '*')

/** Whether a browser asked not to be followed: Do Not Track, or Global
 * Privacy Control. */
export let declined = (nav: {
  doNotTrack?: string | null
  globalPrivacyControl?: boolean
}): boolean => nav.doNotTrack == '1' || nav.globalPrivacyControl == true

/** Whether a page at `path` is one a site never records. */
export let skipped = (path: string, skip: string[] = []): boolean =>
  skip.some((p) => path == p || path.startsWith(p.endsWith('/') ? p : p + '/'))

// The attributes that carry words or addresses: hidden outside `show`, as its
// text is. An input's `value` is hidden everywhere, and so is a long `data-`
// attribute outside `show`, where a page keeps its rows as JSON.
let SAYS = new Set([
  'title',
  'alt',
  'aria-label',
  'aria-description',
  'aria-valuetext',
  'aria-placeholder',
  'placeholder',
  'label',
  'href',
  'src',
  'srcset',
  'poster',
  'action',
  'download',
  'content',
  'cite',
])
let FLAG = 24

/**
 * An attribute's value as recorded, `shown` when its element is inside
 * `show` and not editable.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * equal(scrubbed('aria-label', 'Ada Lovelace', false), '*** ********')
 * equal(scrubbed('aria-label', 'Menu', true), 'Menu')
 * equal(scrubbed('value', 'ada@example.com', true), '***************')
 * equal(scrubbed('class', 'Talk_Column', false), 'Talk_Column')
 * ```
 */
export let scrubbed = (name: string, value: string, shown: boolean): string =>
  name == 'value' ||
    !shown &&
      (SAYS.has(name) || name.startsWith('data-') && value.length > FLAG)
    ? value.replace(/\S/g, '*')
    : value

/** A node as rrweb serializes it: what {@link scrub} reads. */
export type Serial = {
  id: number
  attributes?: Record<string, unknown>
  childNodes?: Serial[]
}

/** An rrweb event as {@link scrub} reads it. */
export type Recorded = {
  type: number
  data?: {
    node?: Serial
    source?: number
    adds?: { node: Serial }[]
    attributes?: { id: number; attributes: Record<string, unknown> }[]
  }
}

let FULL = 2
let INCREMENTAL = 3
let MUTATION = 0

let scrubAll = (
  attributes: Record<string, unknown>,
  shown: boolean,
) => {
  for (let [k, v] of Object.entries(attributes)) {
    if (typeof v == 'string') attributes[k] = scrubbed(k, v, shown)
  }
}

let scrubNode = (n: Serial, shownAt: (id: number) => boolean) => {
  if (n.attributes) scrubAll(n.attributes, shownAt(n.id))
  for (let child of n.childNodes ?? []) scrubNode(child, shownAt)
}

/**
 * Hide what an event's attributes say (`scrubbed`), in a whole snapshot and
 * in the nodes and attributes a change adds. `shownAt` says whether the
 * element with an id is inside `show`. The event is changed in place.
 */
export let scrub = <E extends Recorded>(
  event: E,
  shownAt: (id: number) => boolean,
): E => {
  let { data } = event
  if (event.type == FULL && data?.node) scrubNode(data.node, shownAt)
  if (event.type == INCREMENTAL && data?.source == MUTATION) {
    for (let add of data.adds ?? []) scrubNode(add.node, shownAt)
    for (let change of data.attributes ?? []) {
      scrubAll(change.attributes, shownAt(change.id))
    }
  }
  return event
}

/** Whether an element's text and attributes are recorded as written. */
export let shows = (show: string | undefined, at: Element | null): boolean =>
  !!show && !!at?.closest(show) && !at.closest(TYPED)
