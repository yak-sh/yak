// The person's Updates from every space as the phone holds them: the rows the
// web page's cards are drawn from (@yaks/dashboard/updates-held), each card the
// web page's own (@yaks/dashboard/live-card) on a tree of its own. A card typed
// in redraws no other, and one scrolled out of sight keeps what was typed and
// opened in it. A tree is made when its row is first drawn.
import type { Client } from '@yaks/client'
import { liveCard } from '@yaks/dashboard/live-card'
import { SHOWN, type Update } from '@yaks/dashboard/update-rows'
import { cards, lines } from '@yaks/dashboard/update-cards'
import { holdUpdates } from '@yaks/dashboard/updates-held'
import {
  type Apps,
  cardsView,
  type Placed,
  type Spot,
  type UpdatesView,
} from '@yaks/dashboard/updates-view'
import { type Look, mount, type Mounted, type Node } from '@yaks/native/paint'
import { talkPath } from '@yaks/platform/routes'

/** One row of the list: a card, as last painted, and who hears it painted. */
export type Row = {
  key: string
  eid: string
  /** whether a notification naming `eid` is about it: one names the update, or
   * what the update tells of, such as an app */
  is: (eid: string) => boolean
  node: () => Node | null
  on: (painted: () => void) => () => void
}

// What a box holds, past the boxes around the card: the tree's root, and the
// one whose listeners would paint it all as a single press.
let within = (n: Node | null) => n?.kind == 'box' ? n.children[0] ?? null : n

let hearing = () => {
  let heard = new Set<() => void>()
  return {
    tell: () => {
      for (let f of [...heard]) f()
    },
    on: (f: () => void) => (heard.add(f), () => void heard.delete(f)),
  }
}

export let updating = (
  { person, spaces, apex, graph, look, open, pressed, fell }: {
    person: string
    spaces: Spot[]
    /** the zone the spaces' apps answer under */
    apex: string
    graph: Client
    look: Look
    /** a link pressed in a card of `space`, or a conversation its answer
     * started; `apps` are the space's */
    open: (href: string, space: Spot, apps: Apps) => void
    /** each press in one, for what a browser page's script answers */
    pressed: (on: Element, space: Spot) => void
    fell: (e: unknown) => void
  },
) => {
  let view: UpdatesView = { person, spaces, apex, back: talkPath('updates') }
  let news = holdUpdates(graph, spaces, lines)
  let all = hearing()
  let fresh = new Set<string>()
  let keyOf = (u: Placed) => `${u.space.eid}|${u.eid}`

  let made = (key: string, update: Placed, apps: Apps) => {
    let moved = hearing(), painted = hearing()
    let live = { now: { view, update, apps }, on: moved.on }
    let said = JSON.stringify([update, apps])
    let tree: Mounted | undefined, node: Node | null = null
    let lead = (href: string) =>
      open(href, live.now.update.space, live.now.apps)
    return {
      key,
      eid: update.eid,
      is: (eid: string) =>
        [live.now.update.eid, live.now.update.about].includes(eid),
      on: painted.on,
      node: () => {
        if (!tree) {
          tree = mount(
            liveCard({
              cards,
              live,
              page: graph,
              open: lead,
              pressed: (on) => pressed(on, live.now.update.space),
            }),
            look,
            (n) => {
              node = within(within(n))
              painted.tell()
            },
            { fell, follow: lead },
          )
          // Painted now rather than on the next microtask, so a list measures a
          // row by its card and not by nothing.
          tree.wear({ ...look })
        }
        return node
      },
      show: (update: Placed, apps: Apps) => {
        let next = JSON.stringify([update, apps])
        if (next == said) return
        said = next
        live.now = { view, update, apps }
        moved.tell()
      },
      wear: () => tree?.wear(look),
      drop: () => tree?.(),
    }
  }

  let held = new Map<string, ReturnType<typeof made>>()
  let now = { ready: false, more: false, rows: [] as Row[] }
  let draw = () => {
    if (!news.ready()) return
    let updates = news.updates()
    let next = new Map<string, ReturnType<typeof made>>()
    for (let u of updates.slice(0, SHOWN)) {
      let key = keyOf(u), apps = news.apps(u.space.eid)
      if (fresh.has(key)) u = { ...u, unread: true }
      let row = held.get(key)
      row?.show(u, apps)
      next.set(key, row ?? made(key, u, apps))
    }
    for (let [key, row] of held) if (!next.has(key)) row.drop()
    held = next
    now = {
      ready: true,
      more: updates.length > SHOWN,
      rows: [...next.values()],
    }
    all.tell()
  }
  let off = news.subscribe(draw)
  draw()

  return {
    now: () => now,
    on: all.on,
    /** What is listed is read, as opening the web's page reads it; what was new
     * stays marked until it is read again. */
    read: () => {
      let unread = news.updates().filter((u: Placed<Update>) => u.unread)
      fresh = new Set(unread.map(keyOf))
      draw()
      for (let space of new Set(unread.map((u) => u.space.eid))) {
        // The page graph reports a write that fails.
        Promise.resolve(graph.mutate([{
          entity: { eid: crypto.randomUUID() },
          inboxAction: { kind: 'seen', space, target: space, answer: '' },
        }])).catch(() => {})
      }
    },
    /** What the page says where there is nothing, on a tree of its own. */
    empty: (drawn: (n: Node | null) => void): Mounted =>
      mount(
        cardsView(cards, view, [], () => []),
        look,
        (n) => drawn(within(n)),
        {
          fell,
        },
      ),
    wear: (next: Look) => {
      look = next
      for (let row of held.values()) row.wear()
    },
    close: () => {
      off()
      news.close()
      for (let row of held.values()) row.drop()
    },
  }
}
