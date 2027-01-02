// The phone's page graph: the one a yaks.app page holds (@yaks/platform
// page-graph), over the same door (`REACH`), in which the person's
// conversations with each Operator and their drafts are watched and written.
// Its socket says where the phone's person is, as a browser tab says it
// (@yaks/notify/tab): looking at an Operator while its conversation is on
// screen with the app in front, and not otherwise, so a reply they watch
// arrive is not also pushed to them, and one they are not watching is. Rows
// are kept in a SQLite database on the phone, one for each person, so the app
// opens on what it last had.
import { AppState } from 'react-native'
import NetInfo from '@react-native-community/netinfo'
import { openDatabaseSync } from 'expo-sqlite'
import { type Client, shared } from '@yaks/client'
import { wireSql } from '@yaks/client/wire-sql'
import { render, type Row, type Stmt } from '@yaks/sql/core'
import type { Page } from '@yaks/notify/tab'
import { REACH, TAB_PERSON } from '@yaks/platform/names'
import { PAGE_EPOCH } from '@yaks/dashboard/page-graph'
import { offerWords } from '@yaks/dashboard/offer-rows'
import { updateWords } from '@yaks/dashboard/vocab'
import { actionWords } from '@yaks/inbox/actions-browser'
import { accountWords } from '@yaks/dashboard/account-rows'
import { sideWords } from '@yaks/dashboard/side-rows'
import { spacePagesWords } from '@yaks/dashboard/space-pages'
import { waitingWords } from '@yaks/dashboard/update-waiting'
import { operatorTalkWords } from '@yaks/operator/operator-talk'
import { operatorDraftWords } from '@yaks/operator/operator-drafts'
import {
  messageOf,
  operatorMessageWords,
  SignedOut,
} from '@yaks/operator/operator-message'
import { draftDoc } from '@yaks/draft/vocab'
import { APEX } from './yaks.ts'
import { sending } from './messages.ts'
import { phoneOutbox } from './outbox.ts'
import { report } from './report.ts'

// The graph the phone holds, and whose: nobody else's writes are sent in their
// session, so someone signing in after them opens their own.
let open: { person: string; graph: Client } | undefined

// Whether a conversation is on screen, and who hears that it changed.
let shown = 0
let hearing = new Map<string, Set<() => void>>()
let tell = (...types: string[]) => {
  for (let t of types) for (let f of hearing.get(t) ?? []) f()
}
let here = () => shown > 0 && AppState.currentState == 'active'
AppState.addEventListener('change', (state) => {
  tell('visibilitychange', here() ? 'focus' : 'blur')
  if (state == 'active') back()
})

// The socket reopens at once when the network comes back, as a browser's
// `online` tells it (@yaks/sync `Network`), and when the app comes back to
// the front, where iOS may have closed it while the app slept. What waits to be
// sent goes then too.
let back = () => {
  dispatchEvent(new Event('online'))
  open?.graph.wire?.wake()
}
NetInfo.addEventListener((n) => n.isConnected && back())
let on = (type: string, fn: () => void) =>
  void hearing.set(type, (hearing.get(type) ?? new Set()).add(fn))
let off = (type: string, fn: () => void) => void hearing.get(type)?.delete(fn)

/** The phone as a tab: visible and focused while a conversation is on screen
 * and the app is in front. */
export let phonePage: Page = {
  document: {
    get visibilityState() {
      return here() ? 'visible' : 'hidden'
    },
    hasFocus: here,
    addEventListener: on,
    removeEventListener: off,
  },
  addEventListener: on,
  removeEventListener: off,
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (id) => clearInterval(id as number),
}

/** A conversation came on screen: the phone is looking until the answer is
 * called. */
export let looking = () => {
  shown++
  tell('visibilitychange', 'focus')
  return () => {
    shown--
    tell('visibilitychange', 'blur')
  }
}

// A person's rows on the phone. Write-ahead logging makes each save one append.
let kept = (person: string) => () => {
  let db = openDatabaseSync(`yaks-page-${person}.db`)
  let query = (s: Stmt) => {
    let { sql, params } = render(s)
    return db.getAllSync<Row>(sql, params as (string | number | null)[])
  }
  query({ t: 'pragma', name: 'journal_mode', value: 'wal' })
  return { query }
}

// What an earlier version of the app kept of these rows beside the graph.
for (let i = localStorage.length; i-- > 0;) {
  let key = localStorage.key(i)
  if (key && /^yaks:(talk|rows):/.test(key)) localStorage.removeItem(key)
}

/** `person`'s page graph, the one for every space they talk in. */
export let phoneGraph = (person: string): Client => {
  if (open?.person != person) {
    open?.graph.close()
    open = { person, graph: opened(person) }
  }
  return open.graph
}

// A phone with no network or nobody signed in is no break.
let waits = (e: unknown): boolean =>
  e instanceof TypeError || e instanceof SignedOut ||
  e instanceof Error && e.cause != null && waits(e.cause)

let opened = (person: string): Client =>
  shared(
    new URL(REACH, APEX).href,
    [
      operatorTalkWords,
      draftDoc,
      operatorDraftWords,
      operatorMessageWords,
      sideWords,
      accountWords,
      waitingWords,
      spacePagesWords,
      updateWords,
      offerWords,
      ...actionWords,
    ],
    {
      vault: false,
      wireVault: wireSql(kept(person)),
      epoch: PAGE_EPOCH,
      headers: { [TAB_PERSON]: person },
      // The door takes a socket from its own pages, as a browser's says.
      connect: (url) => {
        let at = new URL(url)
        at.searchParams.set(TAB_PERSON, person)
        let Socket = WebSocket as unknown as new (
          url: string,
          protocols: undefined,
          options: { headers: Record<string, string> },
        ) => WebSocket
        return new Socket(at.href, undefined, { headers: { origin: APEX } })
      },
      outbox: phoneOutbox(localStorage, `${REACH}:${person}`),
      fetch: sending,
      page: phonePage,
      // A drop that stays (@yaks/sync `Dropped`) and a refusal are breaks; a
      // message refused says why where it was sent.
      report: ({ sent, error, refused, subscription }) => {
        if (error && !waits(error)) report(error as Error)
        if (refused && !messageOf(sent)) {
          report(
            Error(`The page graph refused ${subscription ?? 'a write'}`, {
              cause: refused,
            }),
          )
        }
      },
      failed: (e) => report(e as Error),
    },
  )
