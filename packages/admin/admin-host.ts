/**
 * What a host lends the platform admin's pages (./admin-door.ts).
 *
 * @module
 */
import type { Directory } from '@yaks/directory/directory'
import type { Bundle } from '@yaks/graph'
import type { Asking } from '@yaks/identity/asking'
import type { Sessions } from '@yaks/identity/session'
import type { Desk } from '@yaks/operator/desk-pages'
import type { StoreAnswers } from '@yaks/operator/store-answer'
import type { Who } from '@yaks/platform/caller'
import type { Meta, Space } from '@yaks/platform/directory-types'
import type { Host } from '@yaks/platform/host'
import type {
  allSupport,
  setupWaiting,
  supportFor,
} from '@yaks/selling/support-contract-door'
import type { Mounting } from '@yaks/serving/web-page'
import type { calls } from '@yaks/speech/choices'
import type { bound as trackerAt } from '@yaks/tracker/remote'
import type { FunnelDoor, FunnelHost } from '@yaks/visits/admin-funnel'
import type { visitsPage } from '@yaks/visits/admin-visits-page'
import type { appVisits } from '@yaks/visits/visits-view'
import type { Write } from './action.ts'
import type { Reading } from './admin-directory-view.ts'
import type { replayEvents } from './admin-replays-view.ts'

/** What the admin's pages read of their host's settings. */
export type AdminEnv = Host & Mounting & FunnelHost['env'] & {
  /** the tracker the Operator timings are read from */
  TRACKER?: Parameters<typeof trackerAt>[0]
  TRACKER_SECRET?: Parameters<typeof trackerAt>[1]
}

type Visits = Parameters<typeof appVisits>[1]
type Offer = Parameters<typeof calls>[0]

/** What a host lends the admin's pages. */
export type AdminHost<E> =
  & Pick<Sessions<E>, 'sessionAt'>
  & Pick<Asking<E>, 'adminWho'>
  & Pick<StoreAnswers<E>, 'storeAnswer'>
  & {
    directory: (env: E) => Directory
    /** the directory's store, and its door */
    meta: (env: E) => Meta
    store: (env: E) => NonNullable<Meta['door']>
    /** how an inspection is recorded */
    stamping: (env: E) => Write
    /** draws a directory row as a view, over the host's words */
    drawn: Reading['drawn']
    /** the admin a cloud browser's visit was opened for, or null */
    browsingAdmin: (req: Request, env: E) => Promise<string | null>
    /** the object a space's Operator runs in */
    builder: (env: E, space: string) => (
      make: () => Request,
      options?: { replayable: true },
    ) => Promise<Response>
    ledger: (env: E) => FunnelDoor['ledger']
    /** where page recordings are kept */
    replays: (env: E) => Parameters<typeof replayEvents>[0]
    /** the ElevenLabs key the platform serves with */
    creditKey: (env: E) => Promise<string | undefined>
    /** which speech providers are on */
    speechKeyed: (env: E) => Promise<Offer>
    /** who visited one app, several, or every app; null where nothing counts */
    statsOf: (
      env: E,
      app: string,
      days: number,
      now: number,
      bots: boolean,
    ) => Promise<Visits> | null
    statsFor: (
      env: E,
      apps: string[],
      days: number,
      now: number,
      bots: boolean,
    ) => Promise<Map<string, Visits>> | null
    platformOf: (env: E) => Parameters<typeof visitsPage>[1]
    /** support contracts (@yaks/selling/support-contract-door) */
    supportFor: (env: E, space: Space) => ReturnType<typeof supportFor>
    allSupport: (env: E) => ReturnType<typeof allSupport>
    setupWaiting: (env: E, space: Space) => ReturnType<typeof setupWaiting>
    todayOf: (env: E) => string
    /** the dashboard's pages, loaded when one is drawn */
    deskPages: () => Promise<Desk>
    connectionsRow: (
      env: E,
      dir: Directory,
      who: Who & { person: string },
      space: Space,
      ask: string,
      opts: { readOnly: boolean },
    ) => Promise<Bundle>
  }
