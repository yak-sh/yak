/** What a host lends the stores it runs (./store-object.ts): its config and
 * words, its providers, mail and forms, and its ways to its other stores. A
 * package this one cannot depend on is lent here too. */
import type { Embedder } from '@yaks/embedding'
import type { withheld } from '@yaks/billing/withheld'
import type { Bucket, Multipart } from '@yaks/blob'
import type { Vaulting } from '@yaks/connections/vault'
import type { GraphCommandHost } from '@yaks/connector/graph-commands'
import type { Door, Namespace } from '@yaks/durable-object/door'
import type { Child } from '@yaks/durable-object/kind'
import type { KeptFacesHost } from '@yaks/face/kept-faces'
import type { Options as FormsOptions } from '@yaks/forms/graph'
import type { SignupHost } from '@yaks/forms/signup'
import type { Clock } from '@yaks/fp'
import type { Actor, Bundle, NamedTool, ReadOpts } from '@yaks/graph'
import type { Config } from '@yaks/host'
import type { Workspace } from '@yaks/machine'
import type { Sender } from '@yaks/mail'
import type { Noticing } from '@yaks/mail/notices'
import type { StoreDeskHost } from '@yaks/mail/store-desk'
import type { Policy } from '@yaks/member'
import type { Vouch } from '@yaks/member/app-authority'
import type { Directory } from '@yaks/platform/directory-client'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Host } from '@yaks/platform/host'
import type { ProviderNames } from '@yaks/serving/provider-names'
import type { AppModels } from '@yaks/session/model-effects'
import type { AcrossHost } from '@yaks/store/across'
import type { Lent } from '@yaks/store/lent'
import type { Lexicons } from '@yaks/store/lexicons'
import type { Meta } from '@yaks/store/meta'
import type { storeAnswer } from '@yaks/store/store-answer'
import type { PlanKind } from '@yaks/store/store-plans'
import type { Roster } from '@yaks/store/store-roster'
import type { ShapeOf } from '@yaks/store/store-schema'
import type { StoreWords } from '@yaks/store/store-words'
import type { Stored } from '@yaks/store/stored'
import type { RefusedWatch } from '@yaks/tracker/refused-watch'
import type { Steps } from '@yaks/visits/funnel-step'
import type { ServingCopies } from './directory-copy.ts'
import type { pagePresence } from './page-presence.ts'
import type { PersonWatchHost } from './person-watch.ts'

/** The bindings a store reads itself. A host may bind any of them, and more. */
export type StoreBindings = Host & Vaulting & Steps & {
  STORE?: Namespace
  BUILDER?: Namespace
  BLOBS?: Bucket & Multipart
  MODEL_RECEIPTS?: Bucket
  /** the queue its traces and moves are delivered by */
  ERRORS?: { send(rows: Bundle[]): Promise<void> }
  SERVING_COPY?: ServingCopies
  REGIONAL_ROUTE_SPACES?: string
  LEXICON?: Lexicons
  AI?: Parameters<typeof withheld>[0]
  /** draws icons and splashes */
  RASTER?: object
  CLOCK?: Clock
  /** the script this store runs in */
  WORKER_NAME?: string
  /** `1` records what an erase for good drops */
  BACKUP_ERASURES?: string
  CF_ALARM_LOGS_TOKEN?: string
  /** `off` keeps no request traces */
  STORE_TRACING?: string
}

/** What a store lends the standing of its sockets. */
export type SocketStandingHost = {
  /** the app the store holds, or null where no directory is bound */
  app: () => string | null
  directory: () => Directory
  /** the paired screen a preview link carries */
  screen: (
    dir: Directory,
    eid: string,
  ) => Promise<{ person?: string | null } | null>
  /** brings a request's vouch and access up to date with the directory */
  learn: (request: Request) => Promise<unknown>
  vouchOf: (request: Request) => Vouch
  /** keeps a caller's standing */
  vouch: (vouch: Vouch) => void
  /** drops a person's standing */
  forget: (actor: Actor | null | undefined, person: string) => void
  /** told of a check that failed, which answers no */
  failed: (error: unknown) => unknown
}

/** Asks whether a socket's caller may still read, by the store's own grants
 * (`local`) where the directory gives none. */
export type SocketStanding = (
  local: Pick<Policy, 'levelOf'>,
  person: string | null,
  actor?: Actor | null,
  held?: ReadOpts,
  branch?: number,
) => Promise<boolean>

type Desk = StoreDeskHost<Space, App>
type Presenting = NonNullable<
  ReturnType<Parameters<typeof pagePresence>[0]['present']>
>
type Commands = GraphCommandHost['commandAt']

/** What a host lends its stores, over its bindings `E`. */
export type StoreLends<E extends StoreBindings> =
  & Pick<ProviderNames, 'providerRows' | 'planting'>
  & {
    /** the package its traces name */
    package: string
    /** the config behind each plan of a store */
    configOf: (kind: PlanKind) => Config
    shapeOf: ShapeOf
    words: Pick<
      StoreWords,
      | 'appDoc'
      | 'grew'
      | 'lentDocs'
      | 'meant'
      | 'taught'
      | 'unlent'
      | 'unmixed'
      | 'unsaid'
    >
    /** the workers a store may ring, by name */
    workers: (env: E) => Record<string, unknown>

    // Its stores, and the directory among them.
    storeOf: (stores: Namespace, store: string | Child) => Door
    meta: (env: { STORE: Namespace }) => Meta
    fetch: (
      req: Request,
      env: { STORE: Namespace; CLOCK?: Clock },
      scope: 'shared' | 'invocation',
    ) => Promise<Response>
    stamp: (
      env: { STORE: Namespace },
      mutation: { entities: Bundle[] },
    ) => Promise<Bundle[]>
    /** what a directory commit delivers through the bindings */
    delivery: (env: E) => NonNullable<Lent['directory']>
    /** the homes of the words an app borrows */
    reach: Pick<
      AcrossHost<E>,
      'homesOf' | 'borrowedDocs' | 'read' | 'written'
    >
    /** tells a space's other apps of deaths in one */
    mourned: (env: E, app: string, died: string[]) => Promise<unknown>
    /** tells a space's Operator that a store it follows changed */
    heard: (env: E, space: string) => Promise<Response>

    // What an app's store works with.
    appModels: (at: Stored<E>) => Promise<AppModels | undefined>
    embedding: { provider: string; model: string }
    /** the embedder made over the bindings, none where nothing is bound */
    embedder: (env: object) => Embedder | null
    /** the `AI` binding held to a space's budget */
    embeddings: (
      env: E,
      spaceOf: (dir: Directory) => Promise<Space | null>,
    ) => Parameters<typeof withheld>[0]
    faces: KeptFacesHost<E>['store']
    workspace: <T>(
      env: E,
      space: Space,
      app: string,
      use: (workspace: Workspace) => Promise<T>,
    ) => Promise<T>
    commandAt: (env: E, ...args: Parameters<Commands>) => ReturnType<Commands>
    storedTools: (
      ...args: Parameters<Roster['storedTools']>
    ) => Promise<NamedTool[]>
    formsOptions: (at: Stored<E>) => FormsOptions
    signupHost: (at: Stored<E>) => SignupHost
    noticing: (at: Stored<E>) => Noticing

    // The letters it sends.
    outgoing: (env: E, tags?: Record<string, string>) => Sender
    platformPost: (env: E) => Sender
    /** a sender counted against its app's space */
    metering: (
      env: E,
      from: () => string | null,
      sender: Sender,
      app: () => { app: string | null; space: string | null },
    ) => Sender
    account: (env: E, space: string) => ReturnType<Desk['account']>
    appAddress: (
      env: E,
      dir: Directory,
      space: string,
      app: string,
    ) => ReturnType<Desk['preferred']>
    sendsFrom: (
      env: E,
      dir: Directory,
      address: string,
    ) => ReturnType<Desk['sends']>

    // Its pages.
    personLines: (
      env: E,
    ) => Pick<PersonWatchHost, 'spaceRows' | 'personRows' | 'desk'>
    present: (env: E, ...said: Parameters<Presenting>) => ReturnType<Presenting>
    socketStanding: (
      host: Omit<SocketStandingHost, 'screen'>,
    ) => SocketStanding
    visitor: Parameters<typeof storeAnswer>[0]['visitor']
    /** files a page's refused watch as its app's break */
    noted: (
      env: E,
      failure: RefusedWatch,
      at: { space: Space; app: App },
    ) => Promise<void>
  }
