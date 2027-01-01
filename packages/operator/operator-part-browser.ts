// The parts of the Operator's replies drawn live in the tab's page graph
// (@yaks/ux `Part`), each read as the person from the space's Operator store
// (./operator-part.ts). A line drawn here draws its parts itself; one held as
// the server drew it has their places filled (`fill`).
import { createElement as h, type ReactNode, useEffect, useState } from 'react'
import type { Client } from '@yaks/client'
import type { Bundle } from '@yaks/graph'
import { human } from '@yaks/id'
import { asksPage, type Frame } from '@yaks/sync'
import { views as docViews } from '@yaks/doc/views'
import { type HostRegistry, Registry } from '@yaks/react'
import { render } from '@yaks/react/draw'
import { views as signInViews } from '@yaks/identity/signin-part'
import { views } from '@yaks/render/views'
import { opening } from '@yaks/session/conversation-data'
import { componentViews } from '@yaks/session/views'
import { views as taskViews } from '@yaks/task/views'
import { type Front, heldDrafts, type Host, Part, Ux } from '@yaks/ux'
import {
  appPartLine,
  type Draw,
  partLine,
  SIGNED_IN,
  submittedWords,
} from './operator-part.ts'
import { Pressing, views as ownViews } from './views.ts'
import { actionWords, bindActions } from '@yaks/inbox/actions-browser'
import { pageGraph } from '@yaks/dashboard/page-graph'
import {
  Carded,
  type Carding,
  cards,
  parts as cardParts,
} from '@yaks/dashboard/update-cards'
import type { Spot } from '@yaks/dashboard/updates-view'

/** Whose Updates cards a conversation's parts draw, and where: the person,
 * their space and the zone it answers under. */
export type CardsAt = { person: string; spot: Spot; apex: string }

// An update's card among a reply's parts, its actions taken in the person's
// page graph as Updates takes them.
let carding = ({ person, spot, apex }: CardsAt): Carding => ({
  person,
  at: (space) =>
    // A page can hold the same update in its Updates too, so a part's card
    // has ids of its own.
    space == spot.eid
      ? { ...cards, space: spot, apex, scope: 'part' }
      : undefined,
  bind: (root) => {
    let held = new AbortController()
    bindActions(root, pageGraph(actionWords, person), held.signal)
    return () => held.abort()
  },
})

/** How an app part's line is watched: `hear` is given each frame its answer
 * moves by, until what it returns is called. */
export type Held = (
  line: string,
  hear: (frame: Omit<Frame, 'id'>) => void,
) => () => void

// The line watched at the page graph's door on the tab's one socket, its
// frames given here and never put in the page graph. A socket opened again
// answers the line whole, so its first rows replace what was held.
let heldOn = (front: Client): Held => (line, hear) => {
  let wire = front.wire
  if (!wire) {
    hear({ refused: { error: 'Offline', message: 'no connection' } })
    return () => {}
  }
  let again = false
  let off = wire.onConnection((open) => {
    if (open) again = true
  })
  let id = wire.subscribe(line, undefined, {
    receive: (frame) => {
      let whole = again && !!frame.bundles
      if (whole) again = false
      hear(whole ? { ...frame, reset: true } : frame)
    },
  })
  return () => {
    off()
    wire.unsubscribe(id)
  }
}

// Why an app's rows are not drawn, said to the person reading.
let unread = (app: string, refused: Record<string, unknown>): string =>
  refused.code == 'access' || refused.code == 'missing'
    ? `You do not have access to ${app}.`
    : `${app} could not be read.`

// An app's store as a part reads it: watched at the page graph's door as the
// person, for as long as the part is drawn. The tab's page graph does not
// speak an app's words, so its rows are kept here and not there.
let appFront = (space: string, app: string, held: Held): Front => ({
  mutate: () => {},
  ent: () => undefined,
  watch: (query) => {
    let rows: Bundle[] = [], ready = false, refused: string | undefined
    let by = new Map<string, Bundle>()
    let heard = new Set<(rows: Bundle[]) => void>()
    let stop = held(appPartLine(space, app, query), (frame) => {
      if (frame.refused) refused = unread(app, frame.refused)
      else {
        if (frame.reset) by.clear()
        for (let b of frame.bundles ?? []) by.set(b.entity.eid, b)
        for (let eid of frame.gone ?? []) by.delete(eid)
        rows = [...by.values()]
        ready = true
        refused = undefined
      }
      heard.forEach((fn) => fn(rows))
    })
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
      close: () => {
        heard.clear()
        stop()
      },
    }
  },
})

let registry = {
  renderers: [
    // an update is its card, ahead of what its row is otherwise drawn as
    ...cardParts.renderers,
    ...ownViews.renderers,
    ...taskViews.renderers,
    ...docViews.renderers,
    ...signInViews.renderers,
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
  held: Held = heldOn(front),
  /** sends words as the person's next message: a form they sent on a part */
  say?: (words: string) => void,
  /** writes a press of an approval's card (./views.ts `Pressing`) */
  press?: (press: Bundle) => Promise<Bundle[]>,
  /** draws an update as its card (@yaks/dashboard/update-cards `parts`) */
  carded?: CardsAt,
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
      // what the page alone holds (an unstored part, marked `local{}`) is
      // asked of the page; the space's store answers the rest
      watch: (query) =>
        front.watch(asksPage(query) ? query : partLine(space, query)),
      ent: (eid) => front.ent(eid),
    },
    app: (name) =>
      apps.get(name) ??
        apps.set(name, appFront(space, name, held)).get(name),
    drafts: heldDrafts(),
    // a tile has no control that changes a stored row; a form that is not
    // stored is sent as a message of theirs
    write: (b) => {
      if (b.Submitted) say?.(submittedWords(b))
      if (b.SignedIn) globalThis.dispatchEvent?.(new Event(SIGNED_IN))
    },
    name: (eid) =>
      (front.ent(eid)?.doc as { title?: string } | undefined)?.title ?? eid,
    id: (b: Bundle) => human(front.vocab)(b),
    kind: () => '',
    link: (eid) => refs?.(eid) ?? undefined,
    when: (at) => at,
    find: () => Promise.resolve([]),
  }
  let given = carded && carding(carded)
  let drawWith = (host: Host): Draw => (part, entry) =>
    h(
      Carded.Provider,
      { value: given },
      h(
        Pressing.Provider,
        { value: press },
        h(Drawn, null, h(Ux, { host, at: entry }, h(Part, { part, entry }))),
      ),
    )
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
