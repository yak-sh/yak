// A recording as the viewer (./view.ts) plays it: the page as it looked,
// without what the replayed page would try and fail to do in its sandboxed
// frame. Its handlers and autofocus cannot run there, its hints to preload
// fetch nothing it needs, an address the recorder masked (./privacy.ts
// `scrubbed`) or a `blob:` the recorded tab made names nothing, and a masked
// `content` is no value a browser can read.
import { attributesOf, type Recorded } from './privacy.ts'

// The attributes a browser loads or parses when an element is drawn.
let READ = new Set([
  'href',
  'src',
  'srcset',
  'imagesrcset',
  'poster',
  'action',
  'cite',
  'data',
  'background',
  'content',
  'xlink:href',
])

let masked = (value: string) => /^[*\s]+$/.test(value)

// A link that only hints at what to fetch next, which a replay never needs.
let HINT = /^(preload|modulepreload|prefetch|preconnect|dns-prefetch)$/i

/** Whether a replayed page leaves out an attribute. */
export let dead = (name: string, value: unknown): boolean =>
  /^on[a-z]+$/.test(name) || name == 'autofocus' ||
  name == 'rel' && typeof value == 'string' && HINT.test(value.trim()) ||
  typeof value == 'string' && READ.has(name) &&
    (masked(value) || value.startsWith('blob:'))

/**
 * An event without the attributes a replayed page leaves out (`dead`),
 * changed in place: dropped from a node, and a change to one removes it.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let attributes: Record<string, string> = {
 *   src: '*****',
 *   alt: '***',
 *   autofocus: '',
 *   class: 'Logo',
 * }
 * let node = { id: 1, attributes }
 * inert({ type: 2, data: { node } })
 * equal(attributes, { alt: '***', class: 'Logo' })
 * ```
 */
export let inert = <E extends Recorded>(event: E): E =>
  attributesOf(event, (attributes, _, changed) => {
    for (let [k, v] of Object.entries(attributes)) {
      if (!dead(k, v)) continue
      if (changed) attributes[k] = null
      else delete attributes[k]
    }
  })
