/** The iPhone's column of @yaks/ui's style guide, the ./ui plugin facet: each
 * specimen as the iOS shell paints it, drawn in the browser. @module */

import { createElement as h, Fragment, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { TElement } from '@yaks/dom'
import type { Beside, Colors, Composition } from '@yaks/ui'
import { rendering } from '@yaks/ui'
import { sections } from '@yaks/ui/guide'
import { Draw } from './browser.ts'
import { look } from './index.ts'
import { claims } from './ios.ts'
import { type Look, type Node, paint } from './mod.ts'

/** Paint a tree once, as it first draws. It is drawn as markup, with no live
 * root, so nothing of React's is left to run once it is painted. One that
 * throws paints as the notice `mount` gives it. */
export let still = (node: ReactNode, look: Look): Node | null => {
  try {
    let root = new TElement('root')
    root.innerHTML = renderToStaticMarkup(h(Fragment, null, node))
    return paint(root, look)
  } catch (e) {
    return {
      kind: 'web',
      key: 0,
      style: {},
      tag: 'error',
      words: String((e as Error)?.message ?? e),
    }
  }
}

// Each colour as its custom property, so one drawing wears whatever theme and
// scheme its page does.
let roles = (c: Colors): Colors => ({
  ...Object.fromEntries(Object.keys(c).map((k) => [k, `var(--${k})`])),
  bubble: 'var(--bubble, var(--surface))',
  hues: c.hues.map((_, i) => `var(--hue-${i})`),
} as Colors)

let within = (n: Node): Node[] => [
  n,
  ...n.kind == 'box'
    ? n.children.flatMap(within)
    : n.kind == 'sheet'
    ? n.choices.flatMap((c) => within(c.node))
    : [],
]

// What a painting leaves for its caption to say.
let says = (node: Node | null): string => {
  let all = node ? within(node) : []
  let own = [...new Set(all.flatMap((n) => n.as ?? []))]
  let web = all.flatMap((n) => n.kind == 'web' ? [n] : [])
  let broke = web.find((n) => n.tag == 'error')
  return broke
    ? 'fails to paint'
    : !node || node.kind == 'box' && !node.children.length
    ? 'nothing shows'
    : [
      own.length &&
      `iOS’s own control draws ${own.join(', ')}; these are its painted boxes`,
      web.length &&
      `only a browser draws its ${
        [...new Set(web.map((n) => n.tag))].join(', ')
      }`,
    ].filter(Boolean).join('; ')
}

/** Every specimen in the guide of `c`, painted in its skin's native look. */
export let phone = (c: Composition): Beside => {
  let worn = { ...look(roles(c.theme.colors), c), claims: [...claims] }
  return Object.fromEntries(
    Object.values(sections(c)).flatMap((entries) =>
      Object.entries(entries).map(([id, { part, kit, specimens }]) => {
        let entry = part && kit &&
          (rendering(c, kit, part)?.native ?? c.kits[kit][part].native)
        let out = !!part && worn.classes[part]?.display == 'none'
        return [id, {
          says: out
            ? 'Left out on a phone.'
            : part && !entry
            ? 'No native entry: painted from its elements alone.'
            : '',
          specimens: specimens().map(([, node]) => {
            let painted = still(node, worn)
            return {
              says: out ? 'left out' : says(painted),
              html: painted
                ? renderToStaticMarkup(
                  h(
                    'div',
                    { inert: true, style: { padding: 16 } },
                    h(Draw, { node: painted }),
                  ),
                )
                : '',
            }
          }),
        }]
      })
    ),
  )
}

// A host's kits stand as long as it does, so each skin is painted once.
let held = new Map<string, Beside>()
export let beside = {
  iPhone: (c: Composition, skin: string): Beside => {
    let drawn = held.get(skin)
    if (!drawn) held.set(skin, drawn = phone(c))
    return drawn
  },
}
