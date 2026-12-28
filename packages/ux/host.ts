/**
 * What a UX component asks of the page it is on, handed down once from the
 * root of the tree it draws (`Ux`), so one page may hold several: web's page
 * and the inspector's views on one of its cards each hand down their own. The
 * host says what the values mean (the vocabulary, what an entity is called),
 * where each component keeps its own state (the page's graph), where what the
 * person types waits until it is sent (their drafts), where a bundle it emits
 * goes when its caller names nowhere else, and the platform's primitives
 * (where a popout floats). The rest is optional: a host without it
 * gets the plain behavior (no suggestions, a query typed as text, no inline
 * markdown, a popout in the flow).
 *
 * @module
 */

import { useStore } from '@yaks/ui/store'
import {
  createContext,
  createElement as h,
  type FunctionComponent,
  type JSX,
  type ReactNode,
  useCallback,
  useContext,
} from 'react'
import type { Bundle } from '@yaks/graph'
import type { FieldProps } from './completion.ts'
import type { EditOptions } from '@yaks/render'
import type { Vocab } from '@yaks/vocab'
import type { Find } from './hits.ts'

export type { Bundle }

/** A page's own graph, as much as a UX component needs of it: a @yaks/client
 * `client()` over this package's vocabulary (./vocab.ts) is one. */
export type Front = {
  mutate: (bundles: Bundle[]) => unknown
  watch: (query: string) => {
    value: Bundle[]
    /** the first answer has arrived; a watch without it always has */
    readonly ready?: boolean
    /** why the query was refused */
    readonly refused?: string
    /** what is known of the result (@yaks/client `WatchStatus`); a watch
     * without it is `live` when ready and `loading` before */
    readonly status?: 'loading' | 'cached' | 'live' | 'refused'
    /** cut off from the server */
    readonly offline?: boolean
    subscribe: (fn: (rows: Bundle[]) => void) => () => void
    close?: () => void
  }
  ent: (eid: string) => Bundle | undefined
}

/** A person's drafts, by the place they type in: what is typed there and not
 * yet sent ('' for nothing), kept as it is typed, and emptied once it is sent
 * or discarded. Where they are kept is the host's choice; @yaks/draft's `desk`
 * keeps them in the graph, synced to every interface the person uses. */
export type Drafts = {
  text: (place: string) => string
  type: (place: string, text: string) => void
  spend: (place: string) => void
  /** Run `fn` now and again whenever a text it read changes, until the
   * returned function is called: how a component draws again as a draft
   * changes (`useDraft`). */
  follow?: (fn: () => void) => () => void
}

/** Where a popout floats: beside `anchor`, on `side` first. @yaks/ui `Float`
 * is a browser's. */
export type Float = FunctionComponent<{
  anchor: { current: HTMLElement | null }
  side?: 'above' | 'below'
  children?: ReactNode
}>

/** What a page supplies. */
export type Host = {
  /** the vocabulary of the values it changes: what a property is, and
   * whether a client may write it */
  vocab: Vocab
  /** the page's own graph, where each component keeps its own state */
  front: Front
  /** where what is typed over a value waits until it is sent or put back */
  drafts: Drafts
  /** where a bundle a component emits goes when its caller names nowhere
   * else: a value to the graph it came from, an event (./vocab.json) to
   * whoever says it */
  write: (b: Bundle) => unknown
  /** what to call the entity an eid names */
  name: (eid: string) => string
  /** where a link to the entity an eid names goes; absent where nothing
   * links */
  link?: (eid: string) => string | undefined
  /** an app's store, by the app's name, for a part that reads there
   * (./Part.ts), the same one each time it is asked; without it such a part
   * is drawn as its words */
  app?: (name: string) => Front | undefined
  /** the id a person reads: `T-9` */
  id: (b: Bundle) => string
  /** the kind it displays as: `task` */
  kind: (b: Bundle) => string
  /** a moment, in words */
  when: (at: string) => string
  /** the entities a query line answers, asked of the server: a picker's
   * candidates, over the whole graph rather than what this page holds */
  find: Find<Bundle>
  /** how long, in ms, a picker's typed line rests unchanged before `find` is
   * asked; 150 without it */
  settle?: number
  /** how typed input is read (@yaks/render `edit`) */
  editing?: EditOptions
  /** the values seen so far in a well (a property declared `well`): a hook,
   * so the host may hold what it reads while the picker is mounted */
  useValues?: (well: string) => string[]
  /** the query fields (@yaks/filter) a saved query is typed in; without
   * them a query is typed as text */
  fields?: { Filter: FunctionComponent<FieldProps> }
  /** inline markdown, drawn: a value shown `inline` at rest */
  markup?: (text: string) => ReactNode
  /** prose as its reader reads it (@yaks/markdown `drawn`): what a property
   * declaring `prose` (@yaks/vocab) is typed over, so a person edits `T-12`
   * where the store holds its eid, and the store swaps it back on the write;
   * without it, the text as stored */
  prose?: (text: string) => string
  /** what a choice wears beside its word: a status's dot */
  wears?: (comp: string, prop: string, value: string) => ReactNode
  /** where a popout floats; without it, in the flow */
  Float?: Float
}

type Given = { host?: Host; at: string }

let Given = createContext<Given>({ at: '' })

/**
 * `<Ux host={host}>…</Ux>`: every UX component under it reads through
 * `host`. `at` names the consumer that owns what is under it (a card's own
 * eid, a view drawn on it), so the same value drawn in two places keeps two
 * states, and a remount finds its own again. An inner `Ux` names a consumer
 * within the one above it, and keeps its host unless given one.
 */
export let Ux = (
  { host, at, children }: {
    host?: Host
    at?: string
    children?: ReactNode
  },
): JSX.Element => {
  let up = useContext(Given)
  return h(Given.Provider, {
    value: {
      host: host ?? up.host,
      at: at == null ? up.at : up.at ? `${up.at}/${at}` : at,
    },
    children,
  })
}

/** The host handed down. */
export let useHost = (): Host => {
  let { host } = useContext(Given)
  if (!host) throw new Error('@yaks/ux: no host above (wrap the tree in Ux)')
  return host
}

/** The consumer that owns what is drawn here: every `Ux`'s `at` above it,
 * outermost first. */
export let useOwner = (): string => useContext(Given).at

/** Drafts supplied directly by a control's caller or inherited from its host. */
export let useDrafts = (drafts?: Drafts): Drafts => {
  let host = useContext(Given).host
  let found = drafts ?? host?.drafts
  if (!found) throw new Error('@yaks/ux: supply drafts or wrap the tree in Ux')
  return found
}

/** What `read` answers of `drafts`, read again whenever a text it read
 * changes. `deps` are what `read` closes over. */
export let useFollowed = <T>(
  drafts: Pick<Drafts, 'follow'>,
  read: () => T,
  deps: unknown[],
): T => {
  let subscribe = useCallback(
    (wake: () => void) =>
      drafts.follow?.(() => {
        read()
        wake()
      }) ?? (() => {}),
    [drafts, ...deps],
  )
  return useStore(subscribe, read)
}

/** What is typed at `place` in `drafts` (the host's, unless given), drawn
 * again as it changes. */
export let useDraft = (place: string, drafts?: Drafts): string => {
  let d = useDrafts(drafts)
  return useFollowed(d, () => d.text(place), [place])
}

/** Drafts held in this page's memory and lost with it: a specimen's, a
 * test's. A page a person types in keeps theirs in a desk (@yaks/draft). */
export let heldDrafts = (): Drafts & Required<Pick<Drafts, 'follow'>> => {
  let texts = new Map<string, string>()
  let followers = new Set<() => void>()
  let set = (place: string, text: string) => {
    if ((texts.get(place) ?? '') == text) return
    texts.set(place, text)
    for (let fn of [...followers]) fn()
  }
  return {
    text: (place) => texts.get(place) ?? '',
    type: set,
    spend: (place) => set(place, ''),
    follow: (fn) => {
      followers.add(fn)
      fn()
      return () => void followers.delete(fn)
    },
  }
}
