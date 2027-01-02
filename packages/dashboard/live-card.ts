/**
 * One Update's card on a tree of its own, for a host that draws a list row by
 * row (the iOS shell, native/updating.ts): drawn again as its update moves,
 * with its forms taken in the page graph as the web page takes them
 * (@yaks/inbox `bindActions`).
 *
 * @module
 */
import {
  createElement as h,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react'
import type { Client } from '@yaks/client'
import { bindActions, REDRAWN } from '@yaks/inbox/actions-browser'
import {
  type Apps,
  type Cards,
  type Placed,
  placedCard,
  type UpdatesView,
} from './updates-view.ts'

/** What a card shows now, and how it hears that it moved. */
export type Live = {
  now: { view: UpdatesView; update: Placed; apps: Apps }
  on: (moved: () => void) => () => void
}

type Given = {
  cards: Cards
  live: Live
  page: Client
  /** Goes to the conversation an action started. */
  open: (href: string) => void
  /** Hears each press, for what a browser page's script answers
   * (`data-link`, `data-dock-friend`). */
  pressed: (on: Element) => void
}

let Card = ({ cards, live, page, open, pressed }: Given): ReactNode => {
  let [, again] = useState(0)
  // A card keeps one id while it stands, which its actions are held under.
  let [id] = useState(() => crypto.randomUUID())
  let root = useRef<HTMLDivElement>(null)
  useEffect(() => live.on(() => again((n) => n + 1)), [live])
  useEffect(() => {
    let gone = new AbortController()
    let at = root.current!
    bindActions(at, page, gone.signal, open)
    at.addEventListener('click', (e) => pressed(e.target as Element), {
      signal: gone.signal,
    })
    return () => gone.abort()
  }, [page])
  useEffect(() => {
    root.current?.dispatchEvent(new Event(REDRAWN))
  })
  let { view, update, apps } = live.now
  return h(
    'div',
    { ref: root },
    placedCard({ ...cards, mint: () => id }, view, update, apps),
  )
}

/** The card `live` says, as a tree to mount. */
export let liveCard = (given: Given): ReactNode => h(Card, given)
