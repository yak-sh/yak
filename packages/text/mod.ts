/**
 * @yaks/text renders portable renderer trees as text: Markdown for mail and
 * documents, plain text for a CLI or terminal. `h` records the same tags Preact
 * receives; `markdown` and `plain` serialize them without a DOM. Content
 * loses every C0/DEL/C1 byte in text and hrefs, including literal newlines and
 * tabs. Only structural elements introduce output line breaks. Code retains
 * punctuation, not control bytes. Unknown elements keep their children.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
import { define } from '@yaks/render'
 * import { loadVocab } from '@yaks/vocab'
 * import { render } from '@yaks/text'
 *
 * let registry = define([{
 *   view: 'Tile', match: true,
 *   render: (b, h) => h('h2', null, b.entity.eid),
 * }])
 * let bundle = {entity: {eid: 'a'}}
 * let vocab = loadVocab([])
 * assertEquals(render(registry, bundle, 'Tile', vocab), '## a')
 * assertEquals(render(registry, bundle, 'Tile', vocab, {}, 'plain'), 'a')
 * ```
 *
 * @module
 */

import {
  type Bundle,
  type Child,
  type Context,
  needsIn,
  type Registry,
  type RenderContext,
  rendering,
  resolve,
} from '@yaks/render'
import type { Vocab } from '@yaks/vocab'
import { format, type Mode } from './format.ts'
import { h, type Node } from './tree.ts'

export { h, type Node } from './tree.ts'
export type { Mode } from './format.ts'
export { safe, safeHref } from './safe.ts'

export { possessive } from './possessive.ts'

/** Render a tree as Markdown, escaping literal text and preserving code. */
export let markdown = (child: Child<Node>): string => format(child, 'markdown')

/** Render a tree without Markdown emphasis or code markers; links keep their URL. */
export let plain = (child: Child<Node>): string => format(child, 'plain')

/** Resolve a portable renderer to the element tree it draws, unserialized, so
 * a view that draws other entities can hold theirs as children of its own. */
export let tree = (
  registry: Registry,
  bundle: Bundle,
  view: string | undefined,
  vocab: Vocab,
  ctx: Context = {},
): Node | null => {
  let context: RenderContext<Node> = {
    ...ctx,
    readOnly: true,
    vocab,
    render: (view, overrides) =>
      tree(registry, bundle, view, vocab, { ...ctx, ...overrides }),
  }
  let selected = resolve(registry, bundle, view, vocab, context)
  context.needed?.(selected ? needsIn(selected, bundle, vocab) : [])
  return selected
    ? rendering(selected, context)?.(bundle, h, context) ?? null
    : null
}

/** Resolve and serialize a portable renderer; a missing view yields empty text. */
export let render = (
  registry: Registry,
  bundle: Bundle,
  view: string | undefined,
  vocab: Vocab,
  ctx: Context = {},
  mode: Mode = 'markdown',
): string => format(tree(registry, bundle, view, vocab, ctx), mode)

/** A part as a `show` block names it (@yaks/markdown `Part`): a stored entity
 * by its id, the rows of a query, or a bundle written in the text itself. */
export type Part =
  & { view?: string }
  & (
    | { id: string }
    | { query: string; app?: string }
    | { bundle: Record<string, unknown>; name?: string }
  )

let isEntity = (b: Record<string, unknown>): b is Bundle =>
  typeof (b.entity as { eid?: unknown } | null | undefined)?.eid == 'string'

/** Draw a part through the same registry as every other view. `read` returns
 * the bundles a part names (one for an id, its rows for a query), so the host
 * reads its own store. A part nothing draws is its words, never the raw block:
 * so is a bundle that is no entity (a form a page shows), since every view here
 * draws an entity. Its words are its name, or the components it holds. */
export let drawPart = (
  registry: Registry,
  part: Part,
  read: (part: Part) => Bundle[],
  vocab: Vocab,
  ctx: Context = {},
): Node => {
  let found = 'bundle' in part ? [part.bundle].filter(isEntity) : read(part)
  let drawn = found
    .map((b) => tree(registry, b, part.view, vocab, ctx))
    .filter((n): n is Node => n != null)
  if (!drawn.length) {
    let words = 'id' in part
      ? part.id
      : 'query' in part
      ? (part.app ? `${part.app}: ${part.query}` : part.query)
      : part.name ?? (Object.keys(part.bundle).join(' ') || 'part')
    return h('code', null, words)
  }
  if ('query' in part) {
    return h(
      'ul',
      null,
      ...drawn.map((n) => h('li', null, n)),
    )
  }
  return drawn[0]
}
