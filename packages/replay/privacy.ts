// What a recorder never records, as pure functions a page runs before it
// loads anything else (./start.ts) and as it records (./record.ts). It
// imports nothing, so the gate that asks it stays a few hundred bytes, and a
// page's head can name the door without loading the rest of the package.

/** Where a page's recorder posts its chunks. */
export let DOOR = '/api/replay'

/** Suspend recording while a document hosts private UI in place. */
export let PAUSE = 'data-replay-paused'
export let PRIVACY = 'yak-replay-privacy'

/**
 * The other site an address is on, as a host without its `www.` and nothing
 * more: no path and no query, so a search's terms are never kept. The page's
 * own `host`, and what is no address, is ''.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * equal(siteOf('https://www.google.com/search?q=cake', 'a.test'), 'google.com')
 * equal(siteOf('https://a.test/pricing', 'a.test'), '')
 * equal(siteOf('', 'a.test'), '')
 * ```
 */
export let siteOf = (address: string, host: string): string => {
  try {
    let from = new URL(address).host
    return from == host ? '' : from.replace(/^www\./, '')
  } catch {
    return ''
  }
}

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

/** Whether a path matches a skipped prefix. `*` matches one path segment. */
export let skipped = (path: string, skip: string[] = []): boolean =>
  skip.some((prefix) => {
    let parts = path.split('/')
    return prefix.replace(/\/$/, '').split('/').every((part, i) =>
      part == '*' ? !!parts[i] : part == parts[i]
    )
  })

let META = 4
/** A chunk may blame an earlier page for this snapshot. Check its own URL. */
export let privateMeta = (
  event: { timestamp: number },
  skip: string[],
): boolean => {
  let meta = event as { type?: number; data?: { href?: unknown } }
  let href = meta.data?.href
  if (meta.type != META || typeof href != 'string' || !href) return false
  try {
    return skipped(new URL(href, 'https://replay.invalid').pathname, skip)
  } catch {
    return false
  }
}

let CREDENTIAL =
  /[?&#](?:t|token|code|link|access_token|id_token|refresh_token|otp|state)=/i

let withoutQuery = (url: string): string => url.split(/[?#]/, 1)[0]

// The recorder's location has no reason to carry queries or fragments.
// Other strings may carry URL attributes (including inside a snapshot or
// CSS). Drop the whole string when it carries a credential parameter rather
// than risk keeping the tail of a compound attribute (e.g. srcset).
let carriesCredential = (value: string): boolean => {
  try {
    if (CREDENTIAL.test(decodeURIComponent(value).replaceAll('&amp;', '&'))) {
      return true
    }
  } catch { /* a literal percent need not make a string a URL */ }
  return CREDENTIAL.test(value.replaceAll('&amp;', '&'))
}

let stripLinks = (root: object): void => {
  let pending = [root as Record<string, unknown>]
  while (pending.length) {
    let at = pending.pop()!
    for (let [key, value] of Object.entries(at)) {
      if (typeof value == 'string' && carriesCredential(value)) at[key] = ''
      else if (value && typeof value == 'object') {
        pending.push(value as Record<string, unknown>)
      }
    }
  }
}

/** Keep only the location's path and remove credential URLs from event data. */
export let withoutCredentials = <E extends { timestamp: number }>(
  event: E,
): E => {
  let meta = event as E & { type?: number; data?: { href?: unknown } }
  if (meta.type == META && typeof meta.data?.href == 'string') {
    meta.data.href = withoutQuery(meta.data.href)
  }
  stripLinks(meta)
  return event
}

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

let eachNode = (
  n: Serial,
  f: (attributes: Record<string, unknown>, id: number) => void,
) => {
  if (n.attributes) f(n.attributes, n.id)
  for (let child of n.childNodes ?? []) eachNode(child, f)
}

/**
 * Call `f` on each set of attributes an event carries, to change in place:
 * every node of a whole snapshot and of what a change adds, and each change
 * of attributes, where `changed` is true and a null removes one.
 */
export let attributesOf = <E extends Recorded>(
  event: E,
  f: (
    attributes: Record<string, unknown>,
    id: number,
    changed: boolean,
  ) => void,
): E => {
  let { data } = event
  let node = (attributes: Record<string, unknown>, id: number) =>
    f(attributes, id, false)
  if (event.type == FULL && data?.node) eachNode(data.node, node)
  if (event.type == INCREMENTAL && data?.source == MUTATION) {
    for (let add of data.adds ?? []) eachNode(add.node, node)
    for (let change of data.attributes ?? []) {
      f(change.attributes, change.id, true)
    }
  }
  return event
}

/**
 * Hide what an event's attributes say (`scrubbed`), in a whole snapshot and
 * in the nodes and attributes a change adds. `shownAt` says whether the
 * element with an id is inside `show`. The event is changed in place.
 */
export let scrub = <E extends Recorded>(
  event: E,
  shownAt: (id: number) => boolean,
): E =>
  attributesOf(event, (attributes, id) => scrubAll(attributes, shownAt(id)))

/** Whether an element's text and attributes are recorded as written. */
export let shows = (show: string | undefined, at: Element | null): boolean =>
  !!show && !!at?.closest(show) && !at.closest(TYPED)
