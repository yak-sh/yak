// The parts of the Operator's replies drawn live in the tab's page graph
// (@yaks/ux `Part`), each read as the person from the space's Operator store
// (./operator-part.ts). A line drawn here draws its parts itself; one held as
// the server drew it has their places filled (`fill`).
import { createElement as h, type ReactNode, useEffect, useState } from 'react'
import type { Client } from '@yaks/client'
import type { Bundle } from '@yaks/graph'
import { human } from '@yaks/id'
import { views as docViews } from '@yaks/doc/views'
import { type HostRegistry, Registry } from '@yaks/react'
import { render } from '@yaks/react/draw'
import { views } from '@yaks/render/views'
import { opening } from '@yaks/session/conversation-data'
import { componentViews } from '@yaks/session/views'
import { views as taskViews } from '@yaks/task/views'
import { REACH } from '@yaks/platform/names'
import { type Front, heldDrafts, type Host, Part, Ux } from '@yaks/ux'
import { appPartLine, type Draw, partLine } from './operator-part.ts'

/** How an app part's line is asked of the page graph's door. */
export type Ask = (line: string) => Promise<Response>

let asked: Ask = (line) => fetch(`${REACH}/query?q=${encodeURIComponent(line)}`)

// Why an app's rows are not drawn, said to the person reading.
let unread = (app: string, status?: number): string =>
  status == 401 || status == 403 || status == 404
    ? `You do not have access to ${app}.`
    : `${app} could not be read.`

// An app's store as a part reads it: asked of the page graph's door as the
// person, once each time the part is drawn. The tab's page graph does not
// speak an app's words, so its rows are kept here and not there.
let appFront = (space: string, app: string, ask: Ask): Front => ({
  mutate: () => {},
  ent: () => undefined,
  watch: (query) => {
    let rows: Bundle[] = [], ready = false, refused: string | undefined
    let heard = new Set<(rows: Bundle[]) => void>()
    ask(appPartLine(space, app, query)).then(async (answer) => {
      if (!answer.ok) {
        await answer.body?.cancel()
        refused = unread(app, answer.status)
        return
      }
      let got = await answer.json()
      rows = Array.isArray(got) ? got : []
      ready = true
    }, () => {
      refused = unread(app)
    }).then(() => heard.forEach((fn) => fn(rows)))
    return {
      get value() {
        return rows
      },
      get ready() {
        return ready
      },
      get refused() {
        return refused
      },
      subscribe: (fn) => {
        heard.add(fn)
        return () => void heard.delete(fn)
      },
    }
  },
})

let registry = {
  renderers: [
    ...taskViews.renderers,
    ...docViews.renderers,
    ...views.renderers,
  ],
} as unknown as HostRegistry

// A session's part is drawn with the kit, which loads when first asked for
// (@yaks/session/views); until it has, a session is a tile like any entity.
let whole: HostRegistry | undefined
let loading: Promise<HostRegistry> | undefined
let load = (): Promise<HostRegistry> =>
  loading ??= componentViews().then((session) =>
    whole = {
      renderers: [...session.renderers, ...registry.renderers],
    } as unknown as HostRegistry
  )

let Drawn = ({ children }: { children?: ReactNode }) => {
  let [value, set] = useState(whole ?? registry)
  useEffect(() => {
    let on = true
    void load().then((all) => on && set(all))
    return () => {
      on = false
    }
  }, [])
  return h(Registry.Provider, { value }, children)
}

export let liveParts = (
  front: Client,
  space: string,
  mentions?: string,
  ask: Ask = asked,
): {
  draw: Draw
  fill: (box: Element) => void
  close: () => void
} => {
  let { refs } = opening(mentions)
  let apps = new Map<string, Front>()
  let host: Host = {
    vocab: front.vocab,
    front: {
      mutate: (bundles) => front.mutate(bundles),
      watch: (query) => front.watch(partLine(space, query)),
      ent: (eid) => front.ent(eid),
    },
    app: (name) =>
      apps.get(name) ??
        apps.set(name, appFront(space, name, ask)).get(name),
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
  let drawWith = (host: Host): Draw => (part, entry) =>
    h(Drawn, null, h(Ux, { host, at: entry }, h(Part, { part, entry })))
  let draw = drawWith(host)
  let filled = new Set<Element>()
  // A part the server drew stands until the live one beside it has its first
  // answer, so nothing flashes to a loading state: place -> its live twin.
  let waiting = new Map<Element, Element>()
  let answering = (then: () => void): Host => ({
    ...host,
    front: {
      ...host.front,
      watch: (query) => {
        let w = host.front.watch(query)
        let known = () => (w.ready ?? true) || w.refused !== undefined
        let off = () => {}
        let heard = () => {
          if (!known()) return
          off()
          then()
        }
        if (known()) then()
        else off = w.subscribe(heard)
        return w
      },
    },
  })
  let twin = (at: Element) => {
    let live = at.cloneNode(false) as Element
    live.removeAttribute('data-drawn')
    waiting.set(at, live)
    let asked = false
    let swap = () => {
      if (asked) return
      asked = true
      // after the answer is drawn
      setTimeout(() => {
        if (waiting.get(at) != live) return
        waiting.delete(at)
        if (!at.isConnected) return render(null, live)
        at.replaceWith(live)
        filled.add(live)
      })
    }
    render(
      drawWith(answering(swap))(
        JSON.parse(at.getAttribute('data-part')!),
        at.getAttribute('data-entry')!,
      ),
      live,
    )
  }
  let drop = (at: Element) => {
    render(null, at)
    filled.delete(at)
  }
  return {
    draw,
    fill: (box) => {
      for (let at of filled) if (!box.contains(at)) drop(at)
      for (let [at, live] of waiting) {
        if (box.contains(at)) continue
        waiting.delete(at)
        render(null, live)
      }
      for (let at of box.querySelectorAll('[data-part]')) {
        if (filled.has(at) || waiting.has(at)) continue
        if (at.hasAttribute('data-drawn') && at.firstChild) {
          twin(at)
          continue
        }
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
    close: () => {
      ;[...filled].forEach(drop)
      for (let live of waiting.values()) render(null, live)
      waiting.clear()
    },
  }
}
