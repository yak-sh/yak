import type { Bucket } from '@yaks/blob'
import type { Basics, Page, Said } from '@yaks/chat'
import type { Spend } from '@yaks/connections'
import type { Directory } from '@yaks/directory/directory'
import type { Namespace } from '@yaks/durable-object'
import type { Embedder } from '@yaks/embedding'
import type { Operator } from './operator-runtime.ts'
import type { Member } from './operator-route.ts'
import type { Clock } from '@yaks/fp'
import type {
  Bundle,
  Comp,
  Graph,
  NamedTool,
  Tool as GraphTool,
} from '@yaks/graph'
import type { Model, Withholds } from '@yaks/model'
import type { Reads } from '@yaks/persona'
import type { Host as Site } from '@yaks/platform/host'
import type {
  Meta,
  Need,
  Reach as Beyond,
  Role,
  Space,
} from '@yaks/platform/directory-types'
import type { Fetcher } from '@yaks/store/door'
import type { Reach } from '@yaks/store/store-reach'
import type { Told, Tool, ToolContext } from '@yaks/session'
import type { OpenAccount } from '@yaks/billing/model-accounting'
import type { Calling } from '@yaks/tunnel/hosted'
import type { Tally } from '@yaks/workerd/hops'
import type { Runner } from '@yaks/tools'
import type { Was } from './operator-approval-card.ts'
import type { BrowsersLent } from './operator-browser.ts'
import type { Listens } from './operator-listening.ts'
import type { Give } from './operator-given.ts'
import type { Listed } from './operator-lists.ts'
import type { Where } from './operator-rooms.ts'
import type { OperatorStore } from './operator-store.ts'

export type { GraphTool }

export type Surface = Site & {
  STORE: Namespace
  BLOBS: Bucket
  TRACKER?: Fetcher
  TRACKER_SECRET?: string
  CLOCK?: Clock
  AI?: unknown
}

export type Context<Env> = {
  env: Env
  dir: Directory
  person: string
  who?: { actor?: string }
  remote?: boolean
  contentApp?: string
  surface?: 'operator'
  reopen?: () => Directory
  own?: ReturnType<typeof import('./operator-holding.ts').holdingOwn>
  proposalReview?: { space: string; app: string; proposal: string }
}
export type StandingCtx = { role: Role | null; pa: boolean; beyond: Beyond[] }
export type Held = {
  person: string
  role: Role | null
  space: string
  administrative?: boolean
  withholds?: Withholds
}

export type PhoneProof = { pending: true; number: string; message: string }
export type Shown = { reads: Record<string, number>; converts?: boolean }
export type Press = {
  press?: boolean
  decline?: boolean
  who?: string | null
  own?: boolean
  updates?: boolean
  room?: boolean
}
export type Standing = {
  state:
    | 'waiting'
    | 'done'
    | 'used'
    | 'gone'
    | 'failed'
    | 'declined'
    | 'theirs'
    | 'forbidden'
  say?: string
  said?: string
  was?: Was
  logo?: string | null
}
export type RoomReader = {
  recent: (at: Where, page: Page) => Promise<Said[]>
  message: (at: Where, id: string) => Promise<Said | undefined>
  basics: (
    at: Where & { connection: string },
    people: string[],
  ) => Promise<Basics | undefined>
  name: (at: Where & { connection: string }) => Promise<string | undefined>
}

type Speakers = (
  via: string,
  authors: Said['author'][],
) => Promise<Map<string, string>>
type ListedApp = {
  space: Space
  app: import('@yaks/platform/directory-types').App
  kinds: string[]
}
type Machine = (
  env: object,
  space: string,
  person: string,
  calling?: Calling,
) => Promise<typeof fetch | null>
type Beside = { lists: Listed[]; mentions?: string }
type People = {
  read: (q: string) => Bundle[] | Promise<Bundle[]>
  apply: (bundles: Bundle[]) => unknown
  whereabouts?: (people: string[]) => Promise<Bundle[]>
}
type Glance = {
  store: OperatorStore
  space: string
  person: string
  dir: Pick<Directory, 'reachable'>
}
type SendReach = { handoff: boolean; member: boolean }
type SpeakerStanding = { role: Role | null; administrative?: boolean }
type IntegrationReach = {
  ctx?: { person: string; dir: Directory }
  store?: Pick<OperatorStore, 'g'>
  vias?: string[]
}
type ResultHost = { graph: Graph; person: string; space: string }
type Hears = (
  t: Pick<GraphTool, 'name'>,
  out: Bundle[],
  args: Record<string, unknown>,
) => Promise<boolean>
type Known = (address: string) => Promise<boolean>
type AskApproval = (
  act: {
    tool: string
    args: Record<string, unknown>
    say: string
    need?: Need
    of?: string
  },
) => Promise<string>
type ApprovalTurn = {
  known: Known
  transferEmail?: (args: Record<string, unknown>) => Promise<string>
  ours?: (
    connection: string,
    app: string,
    anyone?: boolean,
  ) => Promise<string[] | null>
  named?: (
    args: Record<string, unknown>,
  ) => Promise<{ app: string; service: string; account?: string }>
  connections?: (
    args: Record<string, unknown>,
    tool: 'member_add' | 'app_set' | 'app_update',
  ) => Promise<string[]>
  texted?: boolean
  relayed?: boolean
  person?: string
  place?: string
  role?: Role
}
type Spending = {
  spending?: { name: string; spends: Spend[]; by?: string; run: Tool['run'] }
}
type At = {
  person: string
  session: string
  number?: string
  chat?: boolean
  private?: boolean
  room?: {
    via: string
    connection: string
    room: string
    eid: string
    server?: string
    message: string
  }
  raised?: string
}
type Others = {
  seats: () => Promise<Member[]>
  names: (people: string[]) => Promise<string>
}
type Schedule = {
  give: Give
  runner: (
    occurrence: string,
    ask: import('./operator-working.ts').Ask,
  ) => Promise<Runner>
  helper: (
    occurrence: string,
    ask: import('./operator-working.ts').Ask,
    brief: string,
    heard: boolean,
  ) => Promise<void>
}

/** The platform capabilities needed to compose an Operator. */
export type Host<
  Env extends Surface,
  Ctx extends Context<Env>,
  Complete extends Ctx & StandingCtx,
> = {
  operatorFollowed: (
    ctx: Ctx,
    g: Graph,
    home: string,
    session: string,
  ) => import('./app-working.ts').Following
  calledFor: (
    call: string,
    tally?: Tally | undefined,
  ) => import('./operator-timing.ts').Part[]
  measuredModel: (env: Env, base: Model, provider: string) => Model
  modelStarting: (
    turns: import('./operator-timing.ts').Turn[],
    at: number,
  ) => void
  partOf: (
    row: Bundle | undefined,
    space?: string,
    session?: string,
  ) => import('./operator-timing.ts').Turn | undefined
  recording: (env: Env) => boolean
  recordTurn: (
    env: Env,
    turn: import('./operator-timing.ts').Turn,
    ...parts: import('./operator-timing.ts').Part[]
  ) => void
  stagedFor: (call: string) => string | undefined
  stagedSince: (
    at: number,
    tally?: Tally | undefined,
    until?: number,
  ) => string | undefined
  turnAt: (row: Bundle) => number
  turnEnded: (
    env: Env,
    turn: import('./operator-timing.ts').Turn,
    at: number,
    end?: number,
  ) => void
  waitedSince: (
    at: number,
    tally?: Tally | undefined,
    until?: number,
  ) => string | undefined
  fetchable: (
    space: Pick<Space, 'newcomer' | 'preview'>,
    now?: Date,
  ) => string[] | undefined
  platform: (env: Env) => import('@yaks/model').Lent
  ready: (
    env: object,
    provider: string,
    config: import('@yaks/host').Config,
  ) => boolean
  served: (
    env: object,
    lend: (plug: import('@yaks/host').Plug) => import('@yaks/model').Lent,
    config?: import('@yaks/host').Config,
  ) => Record<string, Model>
  advertised: (
    env: object,
    config: import('@yaks/host').Config,
    name: string,
  ) => boolean
  attached: (
    store: OperatorStore,
    held: { person: string },
    space: Space,
    ids: unknown,
    kept?: import('@yaks/serving/space-file').KeptFile[],
  ) => Promise<import('@yaks/serving/space-file').KeptFile[]>
  fileContext: (
    store: OperatorStore,
    env: Env,
    spaceOf: (session: string) => Promise<Space>,
  ) => (
    window: Bundle[],
    _entries: Bundle[],
    current: { model: Model; name: string; session: string },
  ) => Promise<Map<string, Array<import('@yaks/model').Item>>>
  PROJECTION: string
  showing: (models: Record<string, Model>) => Record<string, Model>
  agents: {
    operator: { provider: string; model: string }[]
    free: { provider: string; model: string }[]
    machine: import('@yaks/model/machine').Lends
  }
  operatorProviders: import('@yaks/host').Config
  operatorSocketProviders: import('@yaks/host').Config
  directoryOf: (
    ns: import('@yaks/durable-object').Namespace,
    git?: Omit<import('@yaks/directory/directory-git').GitStorage, 'STORE'> & {
      STORE?: import('@yaks/durable-object').Namespace
    },
  ) => Directory
  localReach: (
    reach: ReturnType<typeof import('./operator-beyond.ts').reachOf>,
  ) => Promise<{ role: Role | null; pa: boolean; beyond: Array<never> }>
  openOperatorContext: (
    env: Env,
    held: Pick<Held, 'person' | 'administrative' | 'withholds'>,
    eid: string,
    space: Space | Promise<Space>,
    open: () => Directory,
    reach: ReturnType<typeof import('./operator-beyond.ts').reachOf>,
    instrument?: string,
    local?: boolean,
  ) => { here: Ctx; ctx: Promise<Complete> }
  operatorContext: (
    env: Env,
    held: Pick<Held, 'person' | 'administrative'>,
    space: Space,
    open?: () => Directory,
    reach?: ReturnType<typeof import('./operator-beyond.ts').reachOf>,
    local?: boolean,
  ) => Promise<Complete>
  operatorDirectory: (env: Env) => () => Directory
  NAMING: { host: string; name: string }
  inReach: (ctx: Ctx) => Promise<Reach[]>
  described: (
    e: Pick<ListedApp, 'space' | 'app' | 'kinds'>,
    env?: import('@yaks/platform/host').Host,
  ) => string
  listed: (
    ctx: Ctx,
    reach?: (Pick<Reach, 'space' | 'app'> & Partial<Pick<Reach, 'who'>>)[],
    scope?: { space: string },
  ) => Promise<ListedApp[]>
  connected: (
    ctx: Ctx,
    reach: Reach[],
    graph: Graph,
  ) =>
    & { graph: Graph; core: GraphTool[]; search: import('@yaks/mcp').Search }
    & Pick<import('@yaks/mcp').CoreOpts, 'guide' | 'undo' | 'narrow'>
  reaching: (ctx: Ctx, reach: Reach[]) => Promise<Graph>
  coded: <T extends import('@yaks/mcp').Options>(
    opts: T & { hears?: Hears } & {
      own?: {
        tools: NamedTool[]
        graph: Graph
        calls: Graph
        self?: { tools: NamedTool[]; property: Record<string, unknown> }
      }
      unscripted?: Set<string>
      limits?: import('@yaks/platform/routes').Listing
      reach?: Reach[]
    },
    ctx: Ctx,
    local?: ResultHost,
    remote?:
      | import('@yaks/graph').Tool[]
      | (() => Promise<import('@yaks/graph').Tool[]>),
  ) => T & { hears?: Hears } & {
    registry: import('@yaks/tools').Registry
    runner: import('@yaks/tools').Runner
  }
  connectedCatalogue: (
    ctx: Ctx,
    asking?: Calling,
    clients?: import('@yaks/connections/mcp').ConnectedClients,
    listings?: import('@yaks/connections/mcp').Listings,
  ) => Promise<
    { tools: import('@yaks/graph').Tool[]; instructions: Promise<string> }
  >
  connectedTools: (
    ctx: Ctx,
    asking?: Calling,
  ) => Promise<import('@yaks/graph').Tool[]>
  decisionRelay: (
    ctx: Ctx,
    work: OperatorStore,
    conversation: (session: string) => Promise<string>,
  ) => Tool
  relayTools: (
    ctx: Ctx,
    work: OperatorStore,
    remote: import('@yaks/graph').Tool[],
    conversation: (session: string) => Promise<string>,
    asking: Calling,
  ) => Tool[]
  waitingOn: (
    work: OperatorStore,
    person: string,
    lists?: import('./operator-lists.ts').Listed[],
  ) => Promise<string>
  listsOf: (
    env: Env,
    person: string | null | undefined,
    space: string,
    wait?: number,
  ) => Promise<Beside>
  ledger: (host: Graph, records?: Graph) => Graph
  inSpace: (
    ctx: Ctx,
    args: Comp,
    write?: boolean,
    over?: boolean,
  ) => Promise<{ space: Space; who: import('@yaks/platform/caller').Who }>
  platformFault: (
    env: Env,
    space: Space,
    who: import('@yaks/platform/caller').Who,
    word: string,
  ) => Promise<
    | { occurrence: string; fault: string; at?: string; commit: string | null }
    | undefined
  >
  meta: (env: Env) => Meta
  needed: (
    name: string,
  ) => import('@yaks/platform/directory-types').Need | undefined
  accountOf: (env: Env) => OpenAccount<Directory>
  hearing: (
    env: Env,
    where?: (
      call: Bundle,
    ) =>
      | import('@yaks/tracker/refusals').Where
      | Promise<import('@yaks/tracker/refusals').Where>,
  ) => import('@yaks/tools').Refused
  embedder: (bind: object) => Embedder | null
  FLOORS: { floor: number; quoted: number }
  withheld: <
    A extends {
      run(model: string, input: unknown, options?: unknown): Promise<unknown>
    },
  >(door: A, now?: () => number) => A
  embeddings: (
    env: Env,
    spaceOf: (dir: Directory) => Promise<Space | null>,
  ) => import('@yaks/model').Native
  beginning: (
    env: Env,
    space: string,
    work: () => Promise<Pick<Operator, 'conversing'>>,
  ) => (person: string) => Promise<{ session: string; fresh?: Bundle }>
  fromWhom: (who: string, framing: string) => string
  giving: (
    operator: Pick<Operator, 'store' | 'listening'>,
    env: Env,
  ) => (
    telling: Omit<import('./operator-receive.ts').Request, 'space'>,
    text: string,
    item: Bundle,
    beside?: Bundle[],
  ) => Promise<boolean>
  keepFile: (
    env: Env,
    space: Space,
    name: string,
    mime: string,
    sent: import('@yaks/blob').Put,
  ) => Promise<import('@yaks/serving/space-file').KeptFile>
  madeFiles: (
    store: Pick<OperatorStore, 'g'>,
    ctx: Pick<ToolContext, 'call'> | undefined,
    text: string,
    files: import('@yaks/serving/space-file').KeptFile[],
  ) => Promise<Told>
  mailSend: (
    env: Env,
    ctx: Ctx,
    space: Space,
    store: OperatorStore,
  ) => Tool & import('./operator-route.ts').Routed
  proofOf: (
    request: Pick<
      import('./operator-receive.ts').Request,
      'channel' | 'attested' | 'linked' | 'via'
    >,
  ) => string
  replyRows: (
    env: Env,
    space: Space,
    channel: string,
    item: Bundle,
    reply: { eid: string; text: string; target?: string },
    people?: import('@yaks/chat').Named[],
  ) => Promise<Bundle[]>
  safetyOf: (
    env: Env,
    store: OperatorStore,
    space: Pick<Space, 'slug'>,
  ) => (args: Record<string, unknown>, context?: ToolContext) => Promise<string>
  speaker: (
    name: string,
    proof: string,
    { role, administrative }: SpeakerStanding,
    space: Pick<Space, 'slug'>,
  ) => string
  speakersOf: (env: Env, space: Space) => Speakers
  TAKING: Set<string>
  tellAnswer: (give: Give, row: Bundle) => Promise<void>
  handoffsTool: (store: OperatorStore, person: string) => Tool
  offers: (
    { handoff }: SendReach,
  ) => { space: { type: string; description: string } } | { space?: undefined }
  reaches: ({ handoff }: SendReach) => string
  sendReach: (
    env: Env,
    store: OperatorStore,
    space: Space,
    person: string,
    reach: SendReach,
    give: Give,
  ) => import('@yaks/session/send').Reach
  spacesTool: (
    env: Env,
    from: Space,
    person: string,
    beyond: import('@yaks/platform/directory-types').Reach[],
  ) => Tool
  reviewerTools: (
    ctx: Ctx,
    scope: NonNullable<Ctx['proposalReview']>,
  ) => Promise<Tool[]>
  reviewInstructions: string
  operatorTexts: (
    env: Env,
    store: OperatorStore,
    directory: () => Directory,
  ) => import('@yaks/effects').Handler
  textPerson: (
    env: Env,
    space: Space,
    number: string,
    text: string,
    person: string | undefined,
    store: OperatorStore,
  ) => Promise<import('@yaks/host').TextReceipt>
  textSend: (env: Env, ctx: Ctx, space: Space, store: OperatorStore) => Tool
  kernelDir: (env: Env) => Promise<People>
  whereaboutsShow: (
    env: Env,
    person: string,
    space: string,
    dir: () => Pick<Directory, 'at' | 'appAt'>,
  ) => Tool
  updatesList: (g: Glance) => Tool
  acquainted: (store: OperatorStore, members: () => Promise<string[]>) => Known
  agreed: (t: Tool & Spending) => Tool
  approvals: (
    store: OperatorStore,
    run: (
      a: import('./operator-approval-card.ts').Approval,
      by: { who: string | null; space: string },
    ) => Promise<string>,
    roleAt: (space: string, person: string) => Promise<Role | null>,
    named?: (person: string) => Promise<string>,
  ) => (
    eid: string,
    digest: string,
    { press, decline, who, own, updates, room }?: Press,
  ) => Promise<Standing>
  asker: (
    env: Env,
    store: OperatorStore,
    space: Space,
    at: At,
    text: (number: string, words: string) => Promise<unknown>,
    others?: Others,
  ) => AskApproval
  confirming: (tools: Tool[], ask: AskApproval, turn: ApprovalTurn) => Tool[]
  ESCALATING: Record<string, unknown>
  spendingOf: (
    t: Pick<import('@yaks/graph').Tool, 'meta'>,
    run: (t: NamedTool) => Tool['run'],
  ) => Spending
  heardIn: (g: Pick<Graph, 'read'>, out: Bundle[]) => Promise<boolean>
  unvouched: (
    g: Pick<Graph, 'read'>,
    dir: Pick<Directory, 'members' | 'browserOwners'>,
    reach: Reach[],
    person: string,
    operator: string,
    out: Bundle[],
    within?: string,
  ) => Promise<boolean>
  inApp: (
    name: string,
    args: Record<string, unknown>,
  ) => Record<string, unknown>
  readIn: (name: string, args: Record<string, unknown>) => string | undefined
  confirmTextContact: (
    env: Env,
    ctx: Ctx,
    space: Space,
    store: OperatorStore,
    id: string,
    number: string,
    agreed: boolean,
    code?: string,
  ) => Promise<PhoneProof | { confirmed: string }>
  contactAdd: (
    env: Env,
    ctx: Ctx,
    space: Space,
    store: OperatorStore,
  ) => Tool & import('./operator-route.ts').Routed
  SIGNUP: string
  signupTools: (env: Env, space: Space, person: string, phone: string) => Tool[]
  notificationSend: (
    ctx: Ctx,
    space: Space,
    store: OperatorStore,
    only?: import('./operator-alerts.ts').NotifyingFor,
  ) => Tool
  updatesDismiss: (ctx: Ctx, space: Space, store: OperatorStore) => Tool
  chatRead: (
    env: Env,
    store: { g: Graph },
    read: RoomReader,
    speakers?: Speakers,
  ) => Tool
  chatRoomSet: (store: { g: Graph }) => Tool
  chatSend: (env: Env, store: { g: Graph }, space?: boolean) => Tool
  peopleIn: (
    env: Env,
    g: Graph,
    room: string,
  ) => Promise<import('@yaks/chat').Named[]>
  readerOf: (env: Env) => RoomReader
  PLATFORMS: Map<string, import('@yaks/chat').Platform>
  phoneNumbers: (
    env: Env,
    ctx: Ctx,
    space: Space,
    store: OperatorStore,
  ) => Tool & import('./operator-route.ts').Routed
  phoneSend: (env: Env, ctx: Ctx, space: Space, store: OperatorStore) => Tool
  imageNew: (
    env: Env,
    space: Space,
    store: Pick<OperatorStore, 'g'>,
    person?: string,
  ) => Tool
  voiceTools: (
    env: Env,
    ctx: Pick<Ctx, 'person' | 'dir'>,
    space: Space,
    store: Pick<OperatorStore, 'g'>,
  ) => Tool[]
  googleAccounts: (
    env: Env,
    ctx: Pick<Ctx, 'person' | 'dir'>,
    space: Pick<Space, 'eid'>,
  ) => Promise<unknown>
  googleTold: (env: Env, ctx: Ctx, space: Space) => Promise<string>
  googleTools: (env: Env, ctx: Ctx, space: Space) => Promise<Tool[]>
  apiCall: (
    env: Env,
    space: Pick<Space, 'eid' | 'slug'>,
    { ctx, store, vias }: IntegrationReach,
  ) => Tool
  integrationsTold: (
    env: Env,
    ctx: Pick<Ctx, 'person' | 'dir'>,
    space: Pick<Space, 'eid'>,
  ) => Promise<string>
  workFinished: (
    store: OperatorStore,
    row: Bundle,
    text: string,
    give: import('./operator-given.ts').Give,
    error?: string,
  ) => Promise<void>
  fired: (
    store: OperatorStore,
    space: string,
    row: Bundle,
    at: string,
    capabilities: Schedule,
  ) => Promise<void>
  browserTools: (
    env: Env,
    space: Space,
    person: string,
    lent: BrowsersLent,
    store: Pick<OperatorStore, 'g'>,
    turn?: Parameters<typeof import('./operator-browser.ts').browserTools>[3],
  ) => Tool[]
  PICTURE: RegExp
  based: (env: Env) => Promise<void>
  bases: (env: Env) => Reads
  heldBases: (env: Env) => Reads
  spaced: (
    g: import('@yaks/persona').Reads,
    dir: import('@yaks/persona').Reads,
    from: Space,
    env: Env,
    share?: Promise<string | undefined>,
  ) => Promise<Bundle[]>
  oracleContext: (ctx: Ctx, g: Graph, eid: string) => Promise<string>
  oracleMap: (
    ctx: Ctx,
    g: Graph,
    space: Space,
    { reach, shapes }?: {
      reach?: Promise<Reach[]>
      shapes?: boolean
    },
  ) => Promise<string>
  oracleTopic: (ctx: Ctx, g: Graph, said: string) => Promise<string>
  TOPIC: { type: string; description: string }
  topicOf: (b: Bundle | undefined) => string | undefined
  appConnections: (
    ctx: Ctx,
  ) => Required<Pick<ApprovalTurn, 'ours' | 'named' | 'connections'>>
  phones: () => Promise<
    {
      spaceNumbers: (
        env: Env,
        space: Space,
      ) => Promise<{ text?: string; call?: string }>
    }
  >
  connections: () => Promise<
    {
      connectionsRow: (
        env: Env,
        dir: Directory,
        who: { person: string; role: Role | null },
        space: Space,
        page: 'trash',
        options: { readOnly: true; catalog: false },
      ) => Promise<Bundle>
    }
  >
  support: () => Promise<
    {
      readableThread: (
        ctx: Ctx,
        thread: string,
      ) => Promise<
        | { completed?: unknown; eid: string; fault?: string }
        | undefined
      >
      faultFeedback: (
        ctx: Ctx,
        args: Comp,
        fault?: string,
      ) => Promise<{ value?: unknown }>
    }
  >
  tunnel: () => Promise<
    {
      machine: (
        env: Env,
        space: string,
        person: string,
        calling: Calling,
      ) => ReturnType<Machine>
    }
  >
  voice: () => Promise<
    {
      voiceJoin: (env: Env, store: OperatorStore, space: Space) => Tool
      voiceNotes: (
        store: OperatorStore,
        space: Space,
        note: Listens['note'],
        env: Env,
      ) => Tool
    }
  >
  whereabouts: () => Promise<
    {
      whereaboutsItem: (
        env: Env,
        person: string,
        space: string,
      ) => Promise<string | undefined>
    }
  >
  threads: () => Promise<
    {
      threadsItem: (
        store: OperatorStore,
        session: string,
        member: boolean,
      ) => Promise<string | undefined>
    }
  >
}
