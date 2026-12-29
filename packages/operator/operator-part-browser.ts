// The parts of the Operator's replies drawn live in the tab's page graph
// (@yaks/ux `Part`), each read as the person from the space's Operator store
// (./operator-part.ts). A line drawn here draws its parts itself; one held as
// the server drew it has their places filled (`fill`).
import { createElement as h } from 'react'
import type { Client } from '@yaks/client'
import type { Bundle } from '@yaks/graph'
import { human } from '@yaks/id'
import { views as docViews } from '@yaks/doc/views'
import { type HostRegistry, Registry } from '@yaks/react'
import { render } from '@yaks/react/draw'
import { views } from '@yaks/render/views'
import { opening } from '@yaks/session/conversation-data'
import { views as taskViews } from '@yaks/task/views'
import { heldDrafts, type Host, Part, Ux } from '@yaks/ux'
import { type Draw, partLine } from './operator-part.ts'

let registry = {
  renderers: [
    ...taskViews.renderers,
    ...docViews.renderers,
    ...views.renderers,
  ],
} as unknown as HostRegistry

export let liveParts = (
  front: Client,
  space: string,
  mentions?: string,
): {
  draw: Draw
  fill: (box: Element) => void
  close: () => void
} => {
  let { refs } = opening(mentions)
  let host: Host = {
    vocab: front.vocab,
    front: {
      mutate: (bundles) => front.mutate(bundles),
      watch: (query) => front.watch(partLine(space, query)),
      ent: (eid) => front.ent(eid),
    },
    drafts: heldDrafts(),
    // a tile has no control that changes a stored row
    write: () => {},
    name: (eid) =>
      (front.ent(eid)?.doc as { title?: string } | undefined)?.title ?? eid,
    id: (b: Bundle) => human(front.vocab)(b),
    kind: () => '',
    link: (eid) => refs?.(eid) ?? undefined,
    when: (at) => at,
    find: () => Promise.resolve([]),
  }
  let draw: Draw = (part, entry) =>
    h(
      Registry.Provider,
      { value: registry },
      h(Ux, { host, at: entry }, h(Part, { part, entry })),
    )
  let filled = new Set<Element>()
  let drop = (at: Element) => {
    render(null, at)
    filled.delete(at)
  }
  return {
    draw,
    fill: (box) => {
      for (let at of filled) if (!box.contains(at)) drop(at)
      for (let at of box.querySelectorAll('[data-part]')) {
        if (filled.has(at)) continue
        filled.add(at)
        render(
          draw(
            JSON.parse(at.getAttribute('data-part')!),
            at.getAttribute('data-entry')!,
          ),
          at,
        )
      }
    },
    close: () => [...filled].forEach(drop),
  }
}
