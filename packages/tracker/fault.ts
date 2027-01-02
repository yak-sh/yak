// Fault grouping, independent of storage and the reporter.

import { parseUrl } from '@yaks/fp'
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { replaceIds } from '@yaks/id'
import { comp, str, title } from './model.ts'

// A refusal of a name the vocabulary does not know quotes the caller's word,
// then teaches about that word (@yaks/vocab `unknownName`): one fault,
// whichever word a caller guessed. A store on an older deploy still says
// `unknown prop: .name`.
let UNKNOWN =
  /\b(no component called |unknown (?:prop: \.|component ))[\w$-]+[^\n]*/g

// Cloudflare names each of its runtime's internal failures with a reference.
let REFERENCE = /(;\s*reference\s*=\s*)[a-z0-9]+\b/gi

// esbuild content hashes name a release, never a failure site. Keep the
// module name and extension, including the path when one is present.
export let stablePlace = (text: string): string =>
  text.replace(
    /([\w.-]+?)(?:-[\w-]{8})+(\.(?:[cm]?js|css))(?=[:#)\s?]|$)/g,
    '$1$2',
  )

/**
 * A message with its volatile parts replaced by `#`.
 *
 * ```ts
 * import { normalize } from '@yaks/tracker'
 *
 * normalize('T-42 failed at /srv/app.ts:10:3 after 300 tries')
 * // '# failed at # after # tries'
 * normalize('no component called recipy (closest declared: .recipe)')
 * // 'no component called #'
 * ```
 */
export let normalize = (text: string): string =>
  replaceIds(stablePlace(text), () => '#') // human ids: T-3, S-45
    .toLowerCase()
    .replace(
      /\b(sub|cus|cs|pi|si|in|evt|pm|seti|ch|acct|price|prod)_(?:(?:test|live)_)?[a-z0-9]{12,}\b/g,
      '$1_#',
    ) // Stripe's long opaque object ids; keep the object type
    .replace(UNKNOWN, '$1#') // the caller's word, and what is taught about it
    // Cloudflare's per-occurrence reference, after any of its internal errors
    .replace(REFERENCE, '$1#')
    .replace(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,
      '#',
    )
    .replace(/\d{4}-\d{2}-\d{2}t[\d:.]+z?/g, '#') // iso timestamps
    .replace(/\/[^\s:]+/g, '#') // absolute paths
    .replace(/:\d+(:\d+)?/g, '#') // :line:col
    .replace(/\b0x[0-9a-f]+\b/g, '#') // explicit hex numbers
    // a size: the number rule below leaves the one after the `x`
    .replace(/(?<![a-z0-9])\d+x\d+/g, '#x#')
    .replace(/\b[0-9a-f]{6,}\b/g, '#') // hex blobs, short hashes
    .replace(
      /(?<![a-z0-9])[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?/g,
      '#',
    ) // whole numeric values, including decimals and duration suffixes
    .replace(/#+/g, '#')
    .replace(/\s+/g, ' ')
    .trim()

// The first frame of a stack, so two failures at one site key together even
// when their messages differ. Empty when there is no stack (a process that
// died carries none); the key then rests on the kind and the message.
let head = (stack?: string | null): string => {
  if (!stack) return ''
  let lines = stack.split('\n').map((l) => l.trim())
  return normalize(lines.find((l) => l.startsWith('at ')) ?? lines[0] ?? '')
}

// An asset's path without the release hash in its name.
let assetPath = (path: string): string =>
  stablePlace(path).replace(/(\/_yak\/[^/]+)\.[0-9a-f]{10}(\.\w+)$/, '$1$2')

// A script or stylesheet a page fetched and was refused, as the page reporter
// says it (`404 /web/app.js: <answer>`). Its stack is only the page's address,
// so without the file every such refusal would be one bug. Ids in the path are
// whose page it was, never which file.
let refusedFile = (message: string): string | undefined => {
  let match = /^(?:Error: )?(\d{3}) (\/[^\s?#]+\.(?:[cm]?js|css)): /.exec(
    message + ' ',
  )
  if (!match) return
  let path = assetPath(match[2]).split('/').map(normalize).join('/')
  return `${match[1]} ${path}`
}

// Resource errors raised before a module runs have no JavaScript frame.
// Keep the entry's host and path, omitting the release hash of named assets.
let resource = (message: string): string | undefined => {
  let match = /^(?:Error: )?(failed to load [\w-]+) (https?:\/\/\S+)$/.exec(
    message,
  )
  if (!match) return
  let url = parseUrl(match[2])
  if (!url) return
  return `${match[1]} ${url.host}${assetPath(url.pathname)}`
}

/**
 * The key one open bug is filed under: the broken entity's kind, the
 * normalized message, and the normalized top frame of the stack. A failure
 * Cloudflare names by its reference is the platform's, wherever our code
 * met it, so it keys without a frame: one storage reset caught by several
 * calls is one bug. Browser resource reports key on the resource address
 * without query parameters, fragments or the release hash of a named asset,
 * and a script or stylesheet a fetch was refused keys on its status and path.
 *
 * ```ts
 * import { faultKey } from '@yaks/tracker'
 *
 * faultKey('session', 'exit 127 in S-9', 'Error\n    at run (/a.ts:4:1)')
 * // 'session:exit # in #@at run (#)'
 * ```
 */
export let faultKey = (
  kind: string,
  message: string,
  stack?: string | null,
): string => {
  let file = resource(message) ?? refusedFile(message)
  if (file) return `${kind}:${file}`
  let top = message.search(REFERENCE) < 0 ? head(stack) : ''
  return `${kind}:${normalize(message)}${top ? `@${top}` : ''}`
}

/** Reporting and grouping use the same explicit or derived fault. */
export let faultOf = (row: Bundle): string =>
  stablePlace(str(comp(row, 'error').fault)) || faultKey(
    str(comp(row, 'during').kind),
    title(row),
    str(comp(row, 'exception').stack),
  )

/** How the fault of an outside service that did not answer starts: its service,
 * operation and scope follow, so each has a bug of its own (./outside.ts). */
export let OUTSIDE: string = 'outside:'

/** The bug a fault opens in `app` ('' for the platform's own), so a reporter
 * can name it before the tracker groups its occurrence. */
export let bugEid = (app: string, fault: string): string =>
  derivedEid(`tracker-bug|${JSON.stringify([app, fault])}`)

/** Whose stopped work an occurrence is, where its reporter tagged it `rerun`
 * (an Operator conversation's space), or ''. Each owner's is its own report,
 * never folded into another's or counted away, so a fix reaches every owner
 * it stopped (./effects.ts `settle`). */
export let rerunOf = (row: Bundle): string =>
  str((comp(row, 'error').tags as Record<string, unknown> | undefined)?.rerun)
