import { createElement as h } from 'react'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { recalledItems } from '@yaks/memory/earlier'
import { managed, spaced, taskEntityPath } from '@yaks/platform/routes'
import { type Said, step } from '@yaks/session/conversation'
import { entityLink } from '@yaks/ux/entity-popup'

export let RECALL_SOURCE = 'operator:earlier'

let recalled = (b: Bundle) =>
  (b.prompt as Comp | undefined)?.source == RECALL_SOURCE
    ? recalledItems(String((b.content as Comp | undefined)?.body ?? ''))
    : []

/** Resolve the short references already kept in a recall before drawing links. */
export let recallLinks = async (g: Graph, entries: Bundle[]) => {
  let ids = [...new Set(entries.flatMap((b) => recalled(b).map((r) => r.id)))]
  return ids.length ? Object.fromEntries(await g.named(ids)) : {}
}

/** What automatic recall brought to a turn, as plain, linked excerpts. */
export let remembered = (
  b: Bundle,
  { opens, recall = {} }: { opens?: string; recall?: Record<string, string> },
): Said | null => {
  let items = recalled(b)
  if (!items.length) return null
  let page = opens && (managed(opens) ?? spaced(opens))
  let space = page && 'space' in page ? page.space : undefined
  let n = items.length
  let text = `Remembered ${n} earlier ${n == 1 ? 'item' : 'items'}`
  return {
    is: 'step',
    text: [text, ...items.map((item) => item.text)].join('\n\n'),
    node: step(
      text,
      '',
      h(
        'ul',
        {},
        items.map(({ id, text }) =>
          h(
            'li',
            { key: id },
            space && recall[id]
              ? h('a', entityLink(taskEntityPath(space, recall[id])), text)
              : text,
          )
        ),
      ),
    ),
  }
}
