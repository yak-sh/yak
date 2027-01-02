/**
 * A person's Updates in several spaces, held in a page graph: the lines that
 * ask for each space's cards and the apps they link to, watched together. Each
 * host draws from it: a browser page (./updates-list-browser.ts) and the iOS
 * shell (native/updating.ts).
 *
 * @module
 */
import type { Client } from '@yaks/client'
import type { Bundle } from '@yaks/graph'
import { type Update, updateCards } from './update-rows.ts'
import { type Apps, type Placed, placedIn, type Spot } from './updates-view.ts'

/** What a host's cards are drawn from beside @yaks/dashboard's own rows. */
export type Lines = {
  /** The host's other words holding updates (`updatesIn`), each with the
   * line that asks for a space's. */
  also?: Record<string, (space: string) => string>
  /** The apps the cards of a space link to: the line asking for them, and
   * them out of its rows. */
  apps?: {
    line: (space: string) => string
    of: (rows: Bundle[], space: string) => Apps
  }
}

/** What is held: what every space that answered has, and whether all did. */
export type Held = {
  /** Whether every space answered, or was refused. */
  ready: () => boolean
  /** What needs the person first, then the newest. */
  updates: () => Placed<Update>[]
  /** The apps of the space whose eid is given. */
  apps: (space: string) => Apps
  subscribe: (moved: () => void) => () => void
  close: () => void
}

/** Hold the Updates of `spaces` from `graph`. */
export let holdUpdates = (
  graph: Pick<Client, 'watch'>,
  spaces: Spot[],
  { also = {}, apps }: Lines = {},
): Held => {
  let lines = spaces.map(({ eid }) => ({
    eid,
    news: [updateCards, ...Object.values(also)].map((line) =>
      graph.watch(line(eid))
    ),
    apps: apps && graph.watch(apps.line(eid)),
  }))
  let watched = lines.flatMap((l) => [...l.news, ...l.apps ? [l.apps] : []])
  return {
    ready: () => watched.every((w) => w.ready || w.refused),
    updates: () =>
      placedIn(
        lines.flatMap((l) => l.news.flatMap((w) => w.value)),
        spaces,
        ...Object.keys(also),
      ),
    apps: (space) =>
      apps?.of(lines.find((l) => l.eid == space)?.apps?.value ?? [], space) ??
        [],
    subscribe: (moved) => {
      let off = watched.map((w) => w.subscribe(moved))
      return () => {
        for (let stop of off) stop()
      }
    },
    close: () => {
      for (let w of watched) w.close()
    },
  }
}
