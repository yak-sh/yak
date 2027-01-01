import {
  appsNamed,
  filedUnder,
  listedIn,
  listedUnder,
} from './operator-filing.ts'
import { named, toolsNamed } from './operator-named.ts'
import { formsAs } from './operator-signup.ts'
import { approvals } from './operator-approval-answer.ts'
import { asker } from './operator-approval-ask.ts'
import {
  acquainted,
  agreed,
  confirming,
  ESCALATING,
  spendingOf,
} from './operator-approval-policy.ts'
import * as personas from './operator-persona.ts'
import {
  oracleContext,
  oracleMap,
  oracleTopic,
  TOPIC,
  topicOf,
} from './operator-oracles.ts'
import { reviewInstructions } from './operator-proposal.ts'
import { steering } from './operator-steering.ts'
import { handoffsTool } from './operator-handoff-door.ts'
import { agentTell } from './operator-tell.ts'
import { offers, reaches, sendReach } from './operator-session-send.ts'
import { spacesTool } from './operator-staff.ts'
import { updatesList } from './operator-glance.ts'
import { threadsItem } from './operator-threads.ts'
import { consultingOf } from './operator-helpers.ts'
import { offeringOf, recorded } from './operator-offering.ts'
import { tellingOf } from './operator-telling.ts'
import { naming, proven } from './operator-trust.ts'
import { answeringOf } from './operator-answering.ts'
import type { Asker } from './operator-working.ts'
import { listeningOf, type Listens } from './operator-listening.ts'
import {
  actorOf,
  channelAt,
  confirmAt,
  requestAt,
  taskOf,
  workingOf,
} from './operator-acting.ts'
import { modelsOf } from './operator-models.ts'
import { worksFor } from './operator-summary-move.ts'
import { goTo } from './operator-go-tool.ts'
import { mailFrom, url as hostUrl } from '@yaks/platform/host'
import { shareCodeOf, shareLink } from '@yaks/member/referral'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { familyChoice } from '@yaks/model/app-models'
import { and, every, line as q, whole as wholeLine } from '@yaks/query'
import { inputBody, inputSource, UNASKED } from './operator-source.ts'
import { makerOf } from './operator-maker.ts'
import { questionNotice } from './operator-helpers.ts'
import { holdingOwn } from './operator-holding.ts'
import {
  type Bundle,
  type Comp,
  type Graph,
  identityEid,
  mint,
  type NamedTool,
  namedTool,
} from '@yaks/graph'
import { repriced } from '@yaks/openrouter/refresh'
import { SHOW_MISSING } from '@yaks/graph/errors'
import { lend } from '@yaks/harness'
import { skillRead } from '@yaks/harness/skills'
import { readAt, readOpen, readsOf } from '@yaks/harness/worn'
import {
  type ChildLimits,
  contextManagement,
  contextTools,
  forkProgress,
  handling,
  pruneTool,
  sessionTools,
  stopFork,
  type Told,
  type Tool,
  type ToolContext,
  topOf,
  usingOf as usingIn,
} from '@yaks/session'
import type { VoiceLine } from './operator-talk.ts'
import { bugEid, faultOf } from '@yaks/tracker/report'
import { cameBy } from './operator-draw.ts'
import { listing } from '@yaks/mcp'
import { type Model, type Price, withheld as withheldFrom } from '@yaks/model'
import { passing } from './operator-passing.ts'
import { MACHINE } from '@yaks/model/machine'
import {
  machineAccount,
  machineFor,
  machinesOf,
  machineSteps,
} from './operator-machine.ts'
import { activitySource, missing } from './operator-activity.ts'
import type { Calling } from '@yaks/tunnel/hosted'
import { decisionRelay, relayTools, waitingOn } from './operator-relay.ts'
import { artifactsOf } from '@yaks/blob/attachment'
import { inputSchemaOf } from '@yaks/tools/schema'
import {
  CallError,
  invoke,
  unreferenced,
  type Watch,
  watched,
} from '@yaks/tools'
import { ranked, seatsAs } from '@yaks/member/space-people'
import { friendsOf } from '@yaks/friends/friend-reads'
import { withSelection } from './operator-selection.ts'
import { asked as showArgs } from '@yaks/graph/tools'
import type { Options as Trials } from '@yaks/trial/tools'
import {
  administering,
  GENERIC,
  own as ownOf,
  sending,
} from './operator-own.ts'
import { bound as trackerAt } from '@yaks/tracker/remote'
import { workNames } from './operator-work.ts'
import { worded } from '@yaks/tools'
import { resultValue } from '@yaks/context/kept-result'
import type { Handlers } from '@yaks/effects'
import { expiring } from '@yaks/fp'
import { sharing } from '@yaks/workerd/shared'
import type { Role, Space } from '@yaks/platform/directory-types'
import { lettingIn, readingReach } from './operator-beyond.ts'
import { seenBy } from './operator-access.ts'
import type { AppRows } from './operator-part-text.ts'
import { writes } from '@yaks/member'
import { connectedClients } from '@yaks/connections/mcp'
import { refuse } from '@yaks/tools/arguments'
import { rowQuery } from '@yaks/reach/wanted'
import { handlers as stepping } from '@yaks/workflow'
import { stepAs } from './operator-stored-step.ts'
import { commandRef, refusalWords } from '@yaks/tools/errors'
import { transferEmail } from '@yaks/directory/app-transfer-tool'
import { HEED_OPERATOR } from '@yaks/store/door'
import { r2RawObjects } from '@yaks/platform/bucket'
import {
  background as retain,
  caught,
  filed,
  refused,
} from '@yaks/workerd/defects'
import {
  ambient,
  counted,
  counts,
  reached,
  recall as recallHop,
  since,
  spansOf,
  type Tally,
  tallying,
  traced,
} from '@yaks/workerd/hops'
import type { OperatorStore } from './operator-store.ts'
import { type Embedder, sharingText, Withheld } from '@yaks/embedding'
import { warmReads } from './operator-reads.ts'
import {
  HEARSAY,
  PAGE,
  RELAYED,
  SMS,
  UNPROVEN,
  UNTOLD,
} from './operator-trust.ts'
import { type Image, imagesIn } from '@yaks/tools/value'
import { fromBase64 } from '@yaks/fp'
import { HANDOFF } from './operator-handoff.ts'
import { type FileSource, sessionFiles } from './operator-files.ts'
import { itemAt } from '@yaks/session/intake'
import { answeringAt, escalate, escalationAnswer } from './operator-escalate.ts'
import { investigatorOf, oddReport } from './operator-odd.ts'
import { rootAt, spaceOf, withholdsIn } from './operator-root.ts'
import { SEEN, textStatus, untold } from './operator-sent.ts'
import { placeSet } from '@yaks/friends/located'
import { nameSet } from '@yaks/directory/named'
import { privateIn, roomsOf, spaceRooms } from './operator-rooms.ts'
import { spaceTrials } from './operator-trials.ts'
import { UNSUBSCRIBABLE, type Watching } from '@yaks/wake'
import type { Options as WakeOptions } from '@yaks/wake/tools'
import { screenOf } from './operator-panel.ts'
import {
  DESIGN_PROVIDER,
  designModelSet,
  personaFor,
} from './operator-model.ts'
import { BASE } from '@yaks/model/app-models'
import { attachmentKey } from '@yaks/serving/space-file'
import type { Directory } from '@yaks/directory/directory'
import type { Reach } from '@yaks/store/store-reach'
import type {
  Context,
  GraphTool,
  Held,
  Host,
  PhoneProof,
  Press,
  RoomReader,
  Shown,
  Standing,
  StandingCtx,
  Surface,
} from './operator-runtime-host.ts'
import type { BrowsersLent } from './operator-browser.ts'
import type { WireEnv } from '@yaks/connector/person-wire'
import { admin } from '@yaks/identity/admission'

type Store = OperatorStore
export type Options<Ctx> = {
  directory?: () => Directory
  model?: Model
  providers?: Record<string, Model>
  classifier?: Model
  // What titles a session, where not the first cheap model the Worker holds a
  // key for.
  titler?: { provider: string; model: string }
  name?: string
  price?: Price
  latencyTrial?: boolean
  // The machine that answers a person's steps in a space, where not the
  // space's tunnel ({@link machineFor}).
  machine?: (
    space: Space,
    person: string,
    via?: Calling['via'],
  ) => Promise<typeof fetch | null>
  tools?: (ctx: Ctx, files?: FileSource) => Tool[]
  // Told each time a session moved (a step landed, words were given), so a
  // page watching it hears at once (the Builder object's socket).
  tell?: (session: string, caption?: string) => void
  // Told each piece of a reply as the model writes it, once it is stored.
  typing?: (session: string, text: string, turns?: string[]) => void
  hearing?: (session: string, line: VoiceLine, text: string) => void
  // Told when a model's step ends, its words written (before a tool call it
  // asked for, or its answer).
  stepped?: (session: string, willCall: boolean) => void | Promise<void>
  // The browsers people lend this Operator (operator-browser.ts): while a
  // person's side panel is open, their sessions are offered its tools.
  browsers?: BrowsersLent
  // Runs one session handler named as under way, so the report of an isolate
  // killed for its memory says how many steps and tools ran then
  // (@yaks/durable-object `running`).
  timed?: <T>(name: string, work: () => Promise<T>) => Promise<T>
  // How it reads a chat room back through the bot that heard it, where not
  // through the platform's API (operator-room-reads.ts `readerOf`).
  reader?: RoomReader
  // Who holds the leases and calls it takes, and whether another holder is
  // known to be over. By default it is a new holder and every other is over, as
  // where one object runs them all. A host that runs several Operators over one
  // store at once names each by its run's claim, and asks the store whether
  // another's still stands (@yaks/effects `claimed`).
  holding?: {
    me: string
    gone: (holder: string) => boolean | Promise<boolean>
  }
  // Told as a step holds its transcript's lease, and before it checks what
  // stands now, where its host reads ahead for it
  // (@yaks/operator/operator-ahead-door).
  leased?: (session: string) => Promise<void>
  current?: () => void
}
export type Wakes = Pick<WakeOptions, 'tool' | 'watching' | 'only'> & {
  carries?: (context?: ToolContext) => Promise<Omit<Bundle, 'entity'>>
}

export type Roster = {
  space: string
  tasked?: boolean
  member?: boolean
  session?: string
  remote?: boolean
  /** who would answer a trial's calls, which prices a round */
  trials?: Trials
  /** the tools code_mode's scripts may not call (@yaks/connector/code-tools) */
  unscripted?: Set<string>
  /** false where an unverified turn cannot read private correspondence */
  privateHistory?: boolean
  record?: { app: string; space: string }
  wakes?: Wakes
  // The person's servers, when the step already asked for them.
  connecting?: Promise<GraphTool[]>
  /** Current app reach already being read for this step. */
  appReach?: Promise<Reach[]>
}

export type Runtime<Env, Ctx> = {
  memberList: (
    dir: Pick<Directory, 'read' | 'persons'>,
    space: Space,
    person: string,
    role: Role | null,
  ) => Tool
  operatorChoice: (
    env: Env,
    machine?: boolean,
  ) => { provider: string; name: string }
  operatorRoster: (ctx: Ctx, work: Store, options: Roster) => Promise<Tool[]>
  platformBug: (ctx: Ctx, space: Space, g?: Graph) => Tool
  operating: (store: Store, env: Env, options?: Options<Ctx>) => Operator
}

/** The space Operator's composition. Its stack lends the directory, models,
 * platform tools and channel deliveries through the host boundary. */
export let runtime = <
  Env extends Surface,
  Ctx extends Context<Env>,
  Complete extends Ctx & StandingCtx,
>(host: Host<Env, Ctx, Complete>): Runtime<Env, Ctx> => {
  let {
    operatorFollowed,
    calledFor,
    measuredModel,
    modelStarting,
    partOf,
    recording,
    recordTurn,
    recordTurns,
    stagedFor,
    stagedSince,
    turnAt,
    turnsEnded,
    waitedSince,
    fetchable,
    platform,
    ready,
    served,
    advertised,
    attached,
    fileContext,
    PROJECTION,
    showing,
    agents,
    operatorProviders,
    operatorSocketProviders,
    directoryOf,
    localReach,
    openOperatorContext,
    operatorContext,
    operatorDirectory,
    NAMING,
    inReach,
    described,
    listed,
    connected,
    reaching,
    coded,
    connectedCatalogue,
    connectedTools,
    runConnectedCommand,
    listsOf,
    ledger,
    inSpace,
    platformFault,
    meta,
    needed,
    accountOf,
    hearing,
    embedder,
    FLOORS,
    withheld,
    embeddings,
    beginning,
    fromWhom,
    giving,
    keepFile,
    madeFiles,
    mailSend,
    proofOf,
    replyRows,
    safetyOf,
    speaker,
    speakersOf,
    TAKING,
    tellAnswer,
    acrossSpaces,
    reviewerTools,
    operatorTexts,
    textPerson,
    textSend,
    kernelDir,
    whereaboutsShow,
    approvalAsking,
    heardIn,
    unvouched,
    inApp,
    readIn,
    confirmTextContact,
    contactAdd,
    formsTold,
    formTools,
    notificationSend,
    updatesDismiss,
    chatRead,
    chatRoomSet,
    chatSend,
    peopleIn,
    readerOf,
    PLATFORMS,
    phoneNumbers,
    phoneSend,
    imageNew,
    voiceTools,
    googleAccounts,
    googleTold,
    googleTools,
    apiCall,
    integrationsTold,
    workFinished,
    fired,
    browserTools,
    PICTURE,
    shippedPersona,
    choices,
    oracles,
    appConnections,
    phones,
    connections,
    support,
    tunnel,
    voice,
    whereabouts,
  } = host
  let bases = (env: Env) => personas.bases(meta(env))
  let heldBases = (env: Env) => personas.heldBases(meta(env), env.CLOCK)
  let alone = (): NonNullable<Options<Ctx>['holding']> => {
    let me = mint()
    return { me, gone: (holder) => holder != me }
  }
  let comp = (b: Bundle | undefined, name: string) =>
    b?.[name] as Comp | undefined

  /** The artifact row of each file kept in the space that a decision's choices
   * show by its attachment id (@yaks/task `shows`), its media type read from
   * its first bytes. */
  let shownFiles = (
    env: Pick<Env, 'BLOBS'>,
    space: Pick<Space, 'store'> | null,
    choices: unknown,
  ): Promise<Bundle[]> =>
    !space || !Array.isArray(choices) ? Promise.resolve([]) : artifactsOf(
      choices.map((c) => (c as { shows?: unknown })?.shows)
        .filter((id): id is string =>
          typeof id == 'string' && /^[0-9a-f]{64}$/.test(id)
        ),
      async (sha) => {
        let kept = await env.BLOBS.get(attachmentKey(space, sha), {
          range: { offset: 0, length: 64 },
        })
        return kept && new Uint8Array(await kept.arrayBuffer())
      },
    )

  // How the Operator works in its conversations, which `operating` makes so,
  // is the base persona's plugins/yaks-app/persona/conversation.md.

  // What a session carrying on a task is told, where it is given the tool that
  // closes it.
  let ON_TASK =
    ' This session carries on that task: its conversation and tools are recorded on it. Set status done on it only when the requested work is finished; leave it open when asking a question, reporting a limit, or explaining unfinished work.'

  // What every session is told where it is given the tool that asks the person
  // it works for to choose (@yaks/operator/operator-updates).
  let ASKING =
    ' Ask the person you work for: the question reaches them in their Updates under Needs you, with a button for each choice, and what they choose comes back to you in your conversation with them. It is shown alone there, read later and apart from this conversation, so its question says in plain words, to them, what it is about and what choosing does. It is also told to them the way they chose to be alerted, so it reaches them away from this conversation; send no notification_send about it. Use it for a choice that is theirs to make (spending money, sending to people, deleting, or between options of an app), not to confirm routine work or to ask which way to build something. A choice can show what it means beside it, by an id in its shows: an image’s attachment id (from image_new, or a file sent in the conversation), a doc’s id for prose, or a draft’s id (from app_files) to show that draft of an app as it stands, each on its own preview, so options can be chosen between; an app’s eid shows their own draft of it.'

  // The line that tells the Operator how people reach it (@yaks/platform/
  // operator-reach), empty when its numbers cannot be read.
  let reachOf = async (env: Env, space: Space) => {
    let [{ reachTold }, { spaceNumbers }] = await Promise.all([
      import('@yaks/operator/operator-reach'),
      phones(),
    ])
    let numbers = await spaceNumbers(env, space).catch((e) => {
      caught(e, { request: 'operator reach numbers', space: space.slug })
      return {}
    })
    return reachTold({ email: mailFrom(space.slug, null, env), ...numbers })
  }

  // The rows of the model and provider a session's turns are answered by.
  let servedIn = async (g: Graph, session: string) => {
    let using = await usingIn(g, session)
    let eids = [using?.model, using?.provider].filter(Boolean).map(String)
    let rows = eids.length ? await g.get(eids) : []
    let of = (eid: unknown) => rows.find((r) => r?.entity.eid == eid)
    return { model: of(using?.model), provider: of(using?.provider) }
  }

  // The apps of the space a visitor's helper reads, with what each holds.
  let visible = async (here: Ctx, reach: Promise<Reach[]>, space: Space) =>
    await listed(
      here,
      (await reach).filter((r) => r.space.eid == space.eid),
      { space: space.eid },
    ).catch((e) => {
      caught(e, { request: 'operator visible apps', space: space.slug })
      return []
    })

  // What the Operator reads of itself: its own store, where each conversation
  // and every entry in it, its forks and helpers, its memories, its persona and
  // its tasks and requests are kept. The generic reads take `self` to read it
  // instead of the apps, and the memory loop works on it alone (@yaks/memory).
  let SELF = {
    type: 'boolean',
    description:
      'Use your store for chats, entries, forks, helpers, memories, persona, app and space topics, tasks and requests.',
  }
  // What a refusal of an id that names nothing adds, where the id may be one
  // of the other store's: the Operator reads two, and an id names an entity in
  // one of them only.
  let IN_OWN = 'With self: true it reads your own store, where your ' +
    'conversations and their entries, your helpers, memories and tasks are'
  let IN_APPS = "Without self it reads the apps' and the space's own store"
  // graph_show signals an empty selection separately from its recovery prose.
  // Other tools still report unresolved reference arguments in their refusal text.
  let nowhere = (tool: string, error: unknown): error is CallError =>
    error instanceof CallError && (error.code == SHOW_MISSING ||
      tool != 'graph_show' && error.message.includes(' names nothing'))
  let OWN_ONLY = 'This reads your own store: your conversations and their ' +
    "entries, memories and tasks; an app's rows are read with graph_show"
  // The skills the space keeps beside its memories are its own store's alone
  // (@yaks/harness `skillRead`), and the Reads its persona names are the
  // base's, read from the directory.
  let READS = [skillRead.name, 'read_open']
  // The connector's tools the Operator holds as its own: memory_save and
  // memory_recall are its own memories (the space's are store_memory_save and
  // store_memory_recall), the tasks and goals are its own store's
  // (@yaks/operator/operator-own), mail_send is its own letter for the person
  // it works for (an app's is store_mail_send), and operator_chat,
  // operator_read and the conversation tools reach the Operator itself, whose
  // fork, spawn and reads with self are its own of them: held through the
  // connector, a read of its own conversation would leave its object and come
  // back in through the kernel's door.
  let connectorConversations = [
    'operator_chat',
    'operator_run',
    'operator_read',
    'helper_spawn',
    'conversation_start',
    'conversation_send',
    'conversation_read',
    'conversation_recent',
  ]
  // What the apps' listing never offers it, beside the tools its own store
  // holds under the same names (@yaks/operator/operator-own).
  let elsewhere = [
    ...READS,
    ...workNames,
    'mail_send',
    ...connectorConversations,
  ]
  // Where the Operator finds what it no longer holds in front of it, which
  // `SELF` and the memory loop give it, is the base persona's
  // plugins/yaks-app/persona/remembering.md.

  // The tools most turns use, sent whole with every ask. Every other tool the
  // Operator holds is sent once it loads it (@yaks/session `tool_load`), and
  // costs each ask until then a line of that tool's list, so the request does
  // not grow with the platform. code_mode is among them so bulk work starts
  // with a script, not a load; the graph tools are sent with short
  // descriptions (`DIRECT`) to make room for it.
  let CORE = new Set([
    'fork',
    'spawn',
    'search',
    'graph_query',
    'graph_show',
    'graph_apply',
    'memory_save',
    'memory_recall',
    skillRead.name,
    'read_open',
    'escalate',
    'code_mode',
  ])
  // What a break's turn changes beyond its reads: the files of the app that
  // broke, checked and released, and its errors archived once the fix is seen
  // live (unseen.ts `fix`).
  let RELEASING = new Set([
    'app_files',
    'app_preview',
    'app_deploy',
    'app_rollback',
    'app_errors',
  ])

  // Why a turn whose words came from outside the space (operator-trust.ts
  // `HEARSAY`) holds only some of the Operator's tools, as `tool_load` tells it
  // of the rest (@yaks/session `withheld`).
  let OUTSIDE =
    "this turn answers words that are not the person's own (a break, what " +
    "visitors wrote, another thread's note, or what an app's page sent), so " +
    'it holds reads, telling ' +
    'the person, and for a break app_files, app_preview, app_deploy, app_rollback and ' +
    "app_errors, plus subscription_cancel for the person's subscriptions, or for a subscription's firing that subscription alone, and task_update on the task this turn carries on, where it has one. " +
    'A subscription fires once per change, and notification_send with a key never tells the same thing twice, so its turn needs no marker of what it told. ' +
    'Tell the person what you would change instead (notification_send); ' +
    'their own next message gives back every tool.'

  // Why a member's turn on RCS (@yaks/operator/operator-trust `UNPROVEN`) holds only
  // some of the Operator's tools.
  let TEXTED =
    'this turn answers an RCS message, whose sender number can be faked, so it ' +
    'holds reads, telling the person, and its answer, which goes by text to ' +
    'their number. Anything that changes the space or sends elsewhere waits ' +
    'for them to ask in their chat, where a link in your answer signs them in, ' +
    'or by email; tell them so.'

  // What anyone's turn holds beside reads, member or not: telling the platform
  // what they found. Web search and page reads are the provider's own, offered
  // to every turn.
  let OPEN = new Set(['feedback'])

  // What a turn on words from outside the space keeps of a member's own tools:
  // telling the person, and reporting a platform bug.
  let TELLING = new Set(['platform_bug', 'text_send', 'notification_send'])

  // task_update narrowed to the task a turn carries on (`ON_TASK`): a turn on
  // words from outside the space keeps its own record, and no other task.
  let ownTask = (t: Tool, task: string): Tool => {
    let { task: _, updates: __, ...properties } = t.parameters
      .properties as Record<string, unknown>
    let required = (t.parameters.required as string[] | undefined)
      ?.filter((name) => name != 'task' && name != 'updates')
    return {
      ...t,
      description: t.description +
        ' This turn updates only the task it carries on, so it takes no task.',
      parameters: { ...t.parameters, properties, required },
      run: ({ updates: _, ...args }, context) =>
        t.run({ ...args, task }, context),
    }
  }

  // The tools a turn holds, and the rest withheld with why.
  let holding = (
    tools: Tool[],
    held: (t: Tool) => boolean,
    why: (t: Tool) => string,
  ) => tools.map((t) => held(t) ? t : { ...t, withheld: why(t) })

  // The tools whose answer in words is the platform's own: a receipt of what
  // the call did, or what the space's own people and its Operator wrote (its
  // apps' files and settings, its memories, tasks, wakes and trials). Every
  // other answer is `heard` unless it is made only of rows no stranger wrote
  // (operator-heard.ts `heardIn`, T-1860): a command's display, a page, a
  // calendar, a letter, the gallery, a sandbox's output. The mark tells the
  // model whose words it reads; it takes no tool away. A tool answers rows, or
  // is named here once its words are known to be the space's own. code_mode and a child session stamp their own
  // answer from what they heard, an app command its own unless it only says
  // what it wrote (@yaks/connector/app-command `commandReply`), the
  // integration directory its own when it lists what an owner wrote, the
  // gallery (app_published) its own when it lists any offer, and library_add its
  // own when a page is named by its site's title. The unseen errors a write's
  // answer carries say whose words they quote (unseen.ts `unseenBlock`).
  let OWN_WORDS = new Set([
    // the space, its apps, their files, releases and settings
    'graph_schema',
    'space_new',
    'space_set',
    'space_delete',
    'space_restore',
    'space_sell',
    'app_new',
    'app_files',
    'app_deploy',
    'app_versions',
    'app_rollback',
    'app_set',
    'app_delete',
    'app_restore',
    'app_erase',
    'app_list',
    'app_publish',
    'app_transfer',
    'app_unpublish',
    'app_published',
    'app_rate',
    'app_secret_set',
    'app_secret_list',
    'app_secret_remove',
    'secret_set',
    'secret_list',
    'secret_remove',
    'commands',
    'sandbox_write',
    'sandbox_stop',
    'sandbox_ship',
    'store_load',
    'store_restore',
    'store_retry',
    'store_effect_retry',
    'domain_connect',
    'domain_attach',
    'domain_status',
    'domain_mail',
    'domain_dns',
    'domain_detach',
    'member_add',
    'member_remove',
    'grant',
    'screen_pair',
    'guide',
    'about',
    'operator_remove',
    'operator_settle',
    'operator_admit',
    'operator_stop',
    'operator_retry',
    'library_add',
    'library_remove',
    'connection_attach',
    'store_attach',
    'store_merge',
    'connection_lend',
    'connection_limit',
    'connection_need',
    'connection_list',
    'service_connect',
    'integration_publish',
    'integration_set',
    'integration_list',
    'mcp_connect',
    'mcp_remove',
    'number_find',
    'number_buy',
    'number_assign',
    'number_release',
    'number_verify',
    'number_status',
    'search_sitemap',
    'place_find',
    'builder_choose',
    'builder_build',
    'builder_supply',
    'store_builder_build',
    'store_builder_supply',
    'store_builder_choose',
    'store_memory_save',
    'store_memory_forget',
    'store_connection_need',
    'store_connection_list',
    'store_mail_send',
    'mail_reply',
    'code_mode',
    'command',
    // the Operator's own work
    'memory_save',
    'memory_recall',
    'memory_forget',
    'memory_around',
    'trial_pass',
    'trial_hold',
    'trial_tally',
    'trial_plan',
    'trial_match',
    'trial_cap',
    'trial_adopt',
    'trial_pairs',
    'trial_pick',
    'go_to',
    'task_new',
    'task_list',
    'task_update',
    'task_decide',
    'comment_new',
    'decision_new',
    'decision_record',
    'decision_relay',
    'goal_new',
    'goal_list',
    'goal_update',
    'skill_read',
    'read_open',
    'fork',
    'spawn',
    'session_send',
    'session_stop',
    // what the person's own doors sent, set and hold
    'platform_bug',
    'text_send',
    'whereabouts_show',
    'place_set',
    'name_set',
    'contact_add',
    'notification_send',
    'updates_dismiss',
    'mail_send',
    'phone_send',
    'text_status',
    'phone_numbers',
    'image_new',
    'speech_new',
    'voice_design',
    'voice_add',
    'wake_new',
    'wake_list',
    'wake_cancel',
    'design_model_set',
    'subscription_set',
    'subscription_list',
    'subscription_cancel',
    'escalate',
    'escalation_answer',
    'odd_report',
    'calendar_add',
    'gmail_send',
    'gmail_draft',
    'admin_budget',
    'admin_fee',
  ])

  // An answer recorded as `heard`.
  let heardOf = (said: Told): Told =>
    typeof said == 'string'
      ? { text: said, with: { heard: {} } }
      : { ...said, with: { ...said.with, heard: {} } }

  // A tool whose answer is words, as the turn hears them: `heard`, unless its
  // words are its own (`OWN_WORDS`).
  let attended = (t: Tool): Tool =>
    OWN_WORDS.has(t.name) ? t : {
      ...t,
      run: async (args, context) => heardOf(await t.run(args, context)),
      ...t.recover && {
        recover: async (args, context) => {
          let said = await t.recover!(args, context)
          return said === undefined ? said : heardOf(said)
        },
      },
    }

  // A tool that says whether it is deferred keeps its word.
  let deferred = (tools: Tool[]): Tool[] =>
    tools.map((t) =>
      t.deferred != null || CORE.has(t.name) ? t : { ...t, deferred: true }
    )

  // What the Operator is told of a graph tool it holds whole, in place of the
  // tool's own description: enough for a direct call, with bulk work sent into
  // code_mode. code_mode's declarations (called with search and no script)
  // carry each tool's whole description.
  let DIRECT: Record<string, string> = {
    graph_query:
      'Read rows by query, for small, focused answers. For bulk reads, imports or reconciles, call this inside code_mode, filter, join and compare the rows there, and return a concise summary. ' +
      'q is the whole query: .component.property=value with & (and), | (or), != ~= (part of a value) < >, bare search words, .component to require one, !component to exclude one, ' +
      'e.g. .doc.title~=soup&.created.at>2026-11-01 .order=-created.at .limit=5 .fields=doc.title. ' +
      'Name only components graph_schema lists, and qualify each property with its component. .in=<app> reads one app, .count counts, and .after=<last entity.eid> reads the next page. ' +
      "code_mode with search 'graph_query' and no script gives the whole grammar.",
    graph_apply:
      'Write rows in one atomic call, for single edits. For bulk changes, imports or reconciles, call this inside code_mode, build the bundles from source data and existing rows in the script, write batches and return counts. ' +
      'bundles: [{"doc":{"title":"Example"}}] makes a row; an existing entity.eid patches one, and a $name as entity.eid names a new row for the rest of the call. ' +
      'edits set fields, edit text or trash by id; links add or remove relations; check previews the batch. Send only the fields you change. ' +
      'Where a new row cannot be routed, app: "<space>/<app>" names its app. store_restore undoes a mistake. ' +
      "code_mode with search 'graph_apply' and no script gives the whole description.",
  }

  // Large answers stay inside code_mode; focused direct calls remain useful.
  let BULK: Record<string, string> = {
    graph_schema:
      'For bulk work or a schema index, call this inside code_mode and return only the relevant component names and properties. ',
    graph_show:
      'For many entities or large bodies, call this inside code_mode and return only the fields you need. ',
  }

  // What a tool's description says when a subscription can watch its answer.
  let SUBSCRIBABLE =
    ' Subscribable: subscription_set with this tool and its args watches its answer live.'

  // A tool whose declaration names the query it answers (@yaks/tools
  // `watched`), as the Operator offers it: its description says it can be
  // subscribed to, and `watch` says the query for a call's arguments, over the
  // Operator's own store when it reads there (`local`).
  let watchOf = (
    t: Pick<NamedTool, 'name' | 'watch'>,
    local: boolean,
  ): Tool['watch'] =>
    t.watch &&
    ((args) => ({
      // Over the apps, `app` and `space` narrow a watch as they do the read.
      query:
        watchedOr(t.watch!, t.name, local ? args : inApp(t.name, args)).query,
      ...local ? { local } : {},
    }))
  let watchable = (
    tool: Tool,
    t: Pick<NamedTool, 'name' | 'watch'>,
    local: boolean,
  ): Tool => {
    let watch = watchOf(t, local)
    return watch
      ? { ...tool, description: tool.description + SUBSCRIBABLE, watch }
      : tool
  }

  // What a watch over the space's seats names the graph it reads (@yaks/wake
  // `over`).
  let MEMBERS = 'members'

  // member_list's query, as a reading tool declares one (@yaks/tools `watched`).
  let SEATS = ['.member', '.member.person=%{person}', '.member.role=%{role}']

  /** Who is in the space and as what, as `person` reads it (@yaks/member/space-people
   * `seatsAs`): a subscription to it watches the seats live. */
  let memberList = (
    dir: Pick<Directory, 'read' | 'persons'>,
    space: Space,
    person: string,
    role: Role | null,
  ): Tool => ({
    name: 'member_list',
    title: 'See who is in the space',
    step: {
      doing: 'Checking who is in your space…',
      done: 'Checked who is in your space',
      icon: 'look',
    },
    readOnly: true,
    description:
      `Who is in ${space.slug} and as what: each member's seat, its person (eid and name) and their role (owner, editor or viewer). An owner reads every seat; anyone else reads their own. Name a person (their eid) or a role to read only those.${SUBSCRIBABLE}`,
    parameters: {
      type: 'object',
      properties: {
        person: {
          type: 'string',
          description: 'Only this person’s seat, by their eid.',
        },
        role: {
          type: 'string',
          enum: ['owner', 'editor', 'viewer'],
          description: 'Only seats with this role.',
        },
      },
    },
    watch: (args) => ({
      ...watchedOr(SEATS, 'member_list', args),
      over: MEMBERS,
    }),
    run: async (args) =>
      JSON.stringify(
        await seatsAs(
          dir,
          space,
          person,
          role,
          watchedOr(SEATS, 'member_list', args).query,
        ),
      ),
  })

  // The query a declaration answers for these arguments, or the refusal of an
  // argument it plays no part in.
  let watchedOr = (
    watch: Watch,
    name: string,
    args: Record<string, unknown>,
  ) => {
    let said = watched(watch, args)
    if ('refused' in said) {
      throw new CallError(
        'arguments',
        `A subscription to ${name} watches the query it answers, which ${said.refused} plays no part in: leave ${said.refused} out`,
      )
    }
    return said
  }

  // An answer's bundles without the pictures they carried, which are kept as
  // files instead (`shownImages`).
  let imageless = (b: Bundle): Bundle => {
    let output = b.output as Comp | undefined
    if (!output?.images) return b
    let { images: _, ...rest } = output
    return { ...b, output: rest }
  }

  // The pictures a tool answered, kept in the space's bucket and attached to
  // the call that answered them, so the conversation shows them to the model
  // beside its result (operator-inputs.ts `fileContext`). What is said of them
  // joins the tool's words.
  let shownImages = async (
    ctx: Ctx,
    space: string,
    work: Store,
    context: Pick<ToolContext, 'call'>,
    answered: Image[],
  ): Promise<string> => {
    // Only picture types are kept: a connected server can answer any bytes.
    let images = answered.filter((image) => PICTURE.test(image.mime_type))
    if (!images.length) return ''
    try {
      let at = await ctx.dir.at(space)
      if (!at) throw new Error('Operator tool answered images with no space')
      let files = await Promise.all(images.map((image, i) =>
        keepFile(
          ctx.env,
          at,
          `screenshot${images.length > 1 ? `-${i + 1}` : ''}.${
            image.mime_type.slice('image/'.length)
          }`,
          image.mime_type,
          fromBase64(image.data),
        )
      ))
      await madeFiles(work, context, '', files)
      return `\n${
        images.length > 1 ? 'The screenshots are' : 'The screenshot is'
      } shown to you beside this.`
    } catch (error) {
      if (!(error instanceof CallError)) {
        caught(error, { request: 'operator tool images' })
      }
      return `\nThe screenshot could not be shown: ${
        error instanceof Error ? error.message : String(error)
      }`
    }
  }

  /** What a turn lends @yaks/wake's tools: which tools a wake may call, how a
   * watch is read, the subscription its firing may end, and what a wake it sets
   * carries on from it. */

  // Discovery is refreshed before every ask: a deploy may add words and tools.
  let operatorRoster = async (
    ctx: Ctx,
    work: Store,
    {
      space,
      tasked = false,
      member = true,
      session,
      connecting,
      appReach,
      trials,
      remote: allowRemote = member,
      unscripted,
      record,
      privateHistory,
      wakes: { carries, ...lentWakes } = {},
    }: Roster,
  ): Promise<Tool[]> => {
    ctx.dir = ctx.reopen!()
    ctx.surface = 'operator'
    let following = session
      ? operatorFollowed(ctx, work.g, space, session)
      : undefined
    // A server on the person's own machine (tunnel.ts `machine`) is offered only
    // to the Operator of the space whose tunnel reaches it, and is told that
    // their Operator asks, and which conversation: the one this session works
    // for, so a fork's calls and a helper's are the conversation's there too.
    // What the person connected is read beside their reach, needing none of it.
    let asking = operatorAsking(work, space, session)
    ctx.remote = allowRemote
    connecting = allowRemote
      ? connecting ?? connectedTools(ctx, asking)
      : Promise.resolve([])
    connecting.catch(() => {})
    let reach = reached('reach', await (appReach ?? inReach(ctx)))
    let g = reached('vocab', await reaching(ctx, reach))
    // A tool's answer in words is the call's own, as at the connector's door:
    // only what it wrote for an app goes on to the app (ledger.ts). The
    // Operator's own store is read as the person reads it, and only by someone
    // who writes in the space: its memories, tasks and conversations are the
    // space's work, none of a stranger's business (D-151808).
    let landing = ledger(g)
    // Its own tools are its store's composed ones, each over the store as the
    // person reads it: none of them reads a row they could not.
    // A wake is set for the person, wakes the conversation this session works
    // for, and is theirs alone to list and cancel.
    let owner = member && !!ctx.person &&
      await ctx.dir.role({ eid: space }, ctx.person) == 'owner'
    let waking: WakeOptions = {
      ...lentWakes,
      person: ctx.person ?? undefined,
      carry: owner
        ? async (query) => {
          if (await ctx.dir.role({ eid: space }, ctx.person) != 'owner') {
            throw refuse(
              'access',
              'Only a space owner can deliver rows to their linked machine.',
            )
          }
          try {
            let q = rowQuery(query)
            await work.g.read(q, {
              person: ctx.person,
              level: 'owner',
              eids: [space],
            })
          } catch (error) {
            throw refuse(
              'arguments',
              `Cannot carry that query: ${String(error)}`,
            )
          }
        }
        : undefined,
      target: (session) => topOf(work.g, session),
    }
    let kept = ownOf(work, {
      person: ctx.person,
      member,
      owner,
    }, {
      with: {
        '@yaks/trial': { ...trials, picker: ctx.person ?? undefined },
        '@yaks/wake': waking,
      },
    })
    let self = kept.graph
    // A write naming its own tasks without `self` lands in its own store. Those
    // rows are its own, whichever way they were reached.
    let landed = new Set<string>()
    ctx.own = member && !ctx.contentApp && !record
      ? holdingOwn(
        self,
        space,
        { by: ctx.who!.actor!, ...session ? { via: session } : {} },
        (eid) => landed.add(eid),
      )
      : undefined
    let packaged = kept.tools.filter((t) => kept.from(t.name) != GENERIC)
    let ownNamed = new Set([...elsewhere, ...packaged.map((t) => t.name)])
    let memories = member
      ? packaged.filter((t) => kept.from(t.name) == '@yaks/memory')
      : []
    // The generic tools, which work on the apps, or with `self` on its own
    // store, from a direct call and a script alike.
    let generics = member
      ? kept.tools.filter((t) => kept.from(t.name) == GENERIC)
      : []
    let own = new Map(
      member
        ? [...kept.tools, skillRead].map(namedTool).map((t) => [t.name, t])
        : [],
    )
    // Every turn opens the Reads its persona lists, a stranger's helper's too:
    // the tool reaches only those, so it reads the whole store.
    let wear = { bases: heldBases(ctx.env) }
    let reads = namedTool(readOpen(wear))
    // An id given to a tool that names nothing there may be a Read's: its
    // refusal says to open it with read_open.
    let aRead = async (
      tool: string,
      args: Record<string, unknown>,
      session?: string,
    ) => {
      let ids = tool == 'graph_show'
        ? showArgs(args).ids
        : Object.values(args).filter((v) => typeof v == 'string')
      if (!session || !ids.length) return
      let names = await readsOf(work.g, session, wear)
      let id = ids.find((id) => readAt(work.g, names, id, false))
      return id && `${id} is one of your Reads: open it with read_open`
    }
    // What the model reads of an answer from the Operator's own store is drawn
    // (operator-store.ts `readable`): an eid in its prose as the entity's id.
    // An answer is `heard` (operator-heard.ts) unless its words are the
    // tool's own or it is made only of rows no stranger wrote: in the
    // Operator's own store, rows that are not hearsay (`heardIn`); in the apps,
    // rows no app or stranger wrote (`unvouched`).
    // A read of one app is vouched for in that app (`readIn`).
    let hears = async (
      t: { name?: string },
      out: Bundle[],
      from: 'own' | 'apps' | 'remote',
      args: Record<string, unknown>,
    ) =>
      !OWN_WORDS.has(t.name ?? '') &&
      (from == 'own' || t.name == 'graph_apply' && out.length &&
          out.every((b) => landed.has(b.entity.eid))
        ? await heardIn(self, out)
        : await unvouched(
          g,
          ctx.dir,
          reach,
          ctx.person,
          space,
          out,
          readIn(t.name ?? '', args),
        ))
    let run = (
      t: NamedTool,
      host: Graph,
      target: Graph,
      from: 'own' | 'apps' | 'remote',
      elsewhere?: string,
    ): Tool['run'] =>
    async (args, context) => {
      try {
        return await ran(t, host, target, from)(args, context)
      } catch (error) {
        if (!nowhere(t.name, error)) throw error
        let more = (await aRead(t.name, args, context?.session)) ?? elsewhere
        if (!more) throw error
        let { code, message } = error
        throw new CallError(code, `${message}. ${more}`)
      }
    }
    let ran = (
      t: NamedTool,
      host: Graph,
      target: Graph,
      from: 'own' | 'apps' | 'remote',
    ): Tool['run'] =>
    async (args, context) => {
      let call = context!.call
      if (from == 'own') {
        args = filedUnder(
          args,
          await appsNamed(t.name ?? '', args, () => reach),
          space,
        )
        if (listedIn(t.name ?? '', args)) {
          let slug = (await ctx.dir.at(space))?.slug
          args = listedUnder(t.name!, args, { eid: space, slug }, reach)
        }
      }
      let fault: unknown
      let out = await invoke(
        {
          ...call,
          call: {
            ...comp(call, 'call'),
            args,
            actor: { by: ctx.who!.actor!, via: context!.session },
          },
          $actor: {
            by: ctx.who!.actor!,
            via: context!.session,
          },
        },
        t,
        target,
        {
          host,
          report: (e) => {
            fault = e
            caught(e, { request: 'operator tool', tool: t.name })
          },
          signal: context!.signal,
        },
        (answer, state, keeps) =>
          !t.readOnly && !t.applied && state == 'done' && keeps !== false
            ? target.apply(
              answer,
              from == 'own' && t.name == 'subscription_set' &&
                waking.carry && args.carry === true
                ? { trusted: true }
                : undefined,
            )
            : answer,
      )
      let refusal = out.find((b) => b.refusal)
      if (refusal && !refusal.heard) {
        throw new CallError(
          String(comp(refusal, 'refusal')?.code),
          String(comp(refusal, 'content')?.body),
        )
      }
      if (fault) throw fault
      // A picture a tool answered (app_preview's screenshot) reaches the model
      // as a file kept beside the call, as a lent browser's screenshot does
      // (operator-browser.ts): the transcript's words and value carry no bytes.
      let images = refusal ? [] : imagesIn(out)
      if (images.length) out = out.map(imageless)
      let said = from == 'own' ? await work.readable(out) : out
      // A connected server or code_mode can stamp its own answer `heard`.
      // Preserve that stamp even if the server answered with an error.
      let heard = out.some((b) => b.heard) ||
        await hears(t, out, from, args)
      let text = worded(said, Infinity) || JSON.stringify(said)
      if (images.length) {
        text += await shownImages(ctx, space, work, context!, images)
      }
      // A change is kept as its session's work, and its answer ends with what
      // the task it is for still lacks.
      if (!refusal && !t.readOnly && following) {
        if (from == 'own' && context!.session) {
          let home = { eid: space } as Parameters<typeof following.tasked>[0]
          await following.tasked(
            home,
            { person: ctx.person, role: null },
            t.name ?? '',
            args,
            out,
          )
        }
        let lacks = await following.settled(t.name ?? '')
        if (lacks) text += `\n${lacks}`
      }
      // Applied tools already wrote through their own store; generic writes
      // return patches and use the same graph application as the connector.
      return {
        text,
        with: {
          ...refusal ? { refusal: comp(refusal, 'refusal')! } : {
            output: { source: call.entity.eid, value: resultValue(out, t) },
          },
          ...heard ? { heard: {} } : {},
        },
      }
    }
    let emptyShow = (tool: NamedTool, run: Tool['run']): Tool['run'] =>
      tool.name != 'graph_show' ? run : async (args, context) => {
        try {
          return await run(args, context)
        } catch (error) {
          if (!(error instanceof CallError) || error.code != SHOW_MISSING) {
            throw error
          }
          return {
            text: error.message,
            with: {
              output: {
                source: context!.call.entity.eid,
                value: resultValue([], tool),
              },
            },
          }
        }
      }
    let recovery = (
      t: NamedTool,
      host: Graph,
      target: Graph,
      from: 'own' | 'apps' | 'remote',
    ): Pick<Tool, 'recover'> => {
      if (!t.recover) return {}
      return {
        recover: async (args, context) => {
          let found = false
          let read = run(
            {
              ...t,
              applied: true,
              run: async (call, graph, signal) => {
                let answer = await t.recover!(call, graph, signal)
                found = answer.length > 0
                return answer
              },
            },
            host,
            target,
            from,
          )
          let answer = await read(args, context)
          if (found) return answer
        },
      }
    }
    let shaped = (t: NamedTool) => ({
      name: t.name,
      ...t.title ? { title: t.title } : {},
      ...t.step ? { step: t.step } : {},
      description: DIRECT[t.name] ?? (BULK[t.name] ?? '') + t.description,
      // Its run resolves each id where the tool reads (`invoke`), never
      // first in the conversation's store.
      parameters: unreferenced(inputSchemaOf(t)),
      readOnly: t.readOnly,
    })
    // Every tool the connector lists for the person (agent.ts `connected`), to
    // the conversation and each of its forks alike: the list heads the request,
    // so one list keeps the conversation's cached prefix for every fork.
    let remote = reached('connected', await connecting)
    let calls = session ? recorded(work.g, session, space) : work.g
    let apps = listing(coded(
      {
        ...connected(ctx, reach, g),
        reach,
        calls: ledger(g, calls),
        ...member
          ? {
            own: {
              tools: memories,
              graph: self,
              calls,
              self: { tools: generics, property: SELF },
            },
          }
          : {},
        report: (e) => caught(e, { request: 'operator code mode' }),
        refused: hearing(ctx.env, async () => ({
          space,
          session,
          slug: (await ctx.dir.at(space))?.slug,
        })),
        hears: (t, out, args) =>
          hears(
            t,
            out,
            memories.some((m) => m.name == t.name) ||
              args.self && generics.some((m) => m.name == t.name)
              ? 'own'
              : 'apps',
            args,
          ),
        unscripted: new Set([...connectorConversations, ...unscripted ?? []]),
      },
      ctx,
      { graph: work.g, person: ctx.person, space },
      remote,
    )).map(namedTool)
      .filter((t) =>
        !ownNamed.has(t.name) && (member || t.readOnly || OPEN.has(t.name) ||
          ctx.contentApp &&
            (t.name == 'graph_apply' || t.name == 'app_propose'))
      )
    let restricted = ctx.contentApp && reach[0]
    if (record || ctx.contentApp) {
      let graph = new Set([
        'graph_query',
        'graph_show',
        'graph_schema',
        'graph_apply',
      ])
      if (restricted) graph.add('app_propose')
      return apps.filter((tool) => graph.has(tool.name)).map((tool) => {
        let scoped = (args: Record<string, unknown>) => {
          let { self: _, branch: __, ...scope } = args
          let app = restricted && tool.name == 'app_propose'
            ? { app: restricted.app.slug, space: restricted.space.slug }
            : undefined
          return { ...scope, ...record, ...app }
        }
        let use = ran(tool, g, landing, 'apps')
        let { recover } = recovery(tool, g, landing, 'apps')
        return {
          ...shaped(tool),
          run: emptyShow(tool, (args, context) => use(scoped(args), context)),
          ...recover
            ? { recover: (args, context) => recover(scoped(args), context) }
            : {},
        }
      })
    }
    return [
      ...remote.map(namedTool).map((t): Tool => ({
        ...shaped(t),
        binding: JSON.stringify([t.meta?.server, t.meta?.remoteName]),
        run: run(t, g, landing, 'remote'),
        ...recovery(t, g, landing, 'remote'),
        ...spendingOf(t, (one) => run(one, g, landing, 'remote')),
      })),
      // Their own words, sent on to their machine as theirs: only someone who
      // writes in the space, as the rest of what changes anything is. What
      // they answer is a receipt of the relay, in the platform's words.
      ...member
        ? [
          ...relayTools(
            runConnectedCommand,
            ctx,
            work,
            remote,
            (s) => topOf(work.g, s),
            asking,
          ),
          decisionRelay(ctx, work, (s) => topOf(work.g, s), needed),
        ]
        : [],
      ...apps.map((t): Tool => {
        let ours = own.get(t.name)
        let there = run(t, g, landing, 'apps', ours && IN_OWN)
        if (!ours) {
          return watchable(
            {
              ...shaped(t),
              run: emptyShow(t, there),
              ...recovery(t, g, landing, 'apps'),
            },
            t,
            false,
          )
        }
        let here = run(ours, self, self, 'own', IN_APPS)
        let tool = shaped(t)
        // Watched as it is read: over the apps, or with self over its own
        // store.
        let overApps = watchOf(t, false), overOwn = watchOf(ours, true)
        let combined: Tool = {
          ...tool,
          ...(overApps || overOwn) && {
            description: tool.description + SUBSCRIBABLE,
            watch: ({ self: reads, ...args }: Record<string, unknown>) => {
              let { space: _, app: __, ...mine } = args
              let watch = reads ? overOwn : overApps
              if (!watch) {
                throw new CallError('arguments', UNSUBSCRIBABLE(t.name))
              }
              return watch(reads ? mine : args)
            },
          },
          ...(t.recover || ours.recover) && {
            recover: ({ self: reads, ...args }, context) => {
              let { space: _, app: __, ...own } = args
              return reads
                ? recovery(ours, self, self, 'own').recover?.(own, context)
                : recovery(t, g, landing, 'apps').recover?.(args, context)
            },
          },
          parameters: {
            ...tool.parameters,
            properties: {
              ...tool.parameters.properties as Record<string, unknown>,
              self: SELF,
            },
          },
          // Its own store is one store, so the app and space that narrow a
          // read of the apps name nothing there. An id the apps do not hold
          // is read there too, since an eid names one entity in one store, and
          // reported as a miss when that store holds none either.
          run: async ({ self: reads, ...args }, context) => {
            let { space: _, app: __, ...own } = args
            if (reads) return here(own, context)
            try {
              return await there(args, context)
            } catch (error) {
              if (!nowhere(t.name, error)) throw error
              try {
                return await here(own, context)
              } catch (miss) {
                if (!nowhere(t.name, miss)) throw miss
                throw error
              }
            }
          },
        }
        if (t.name != 'graph_show') return combined
        let { dir, person, env } = ctx
        let showing = withSelection(combined, reach, {
          seat: async () => (await dir.seatedIn(person, [space]))[0],
          friends: () => friendsOf(dir, person),
          people: async () => ranked(await dir.people([space], person)),
          connections: async ({ space, role }) =>
            (await connections()).connectionsRow(
              env,
              dir,
              { person, role },
              space,
              'trash',
              { readOnly: true, catalog: false },
            ),
        }, (rows) => resultValue(rows, t))
        return { ...showing, run: emptyShow(t, showing.run) }
      }),
      { ...shaped(reads), run: run(reads, work.g, work.g, 'own') },
      ...[...own.values()]
        .filter((t) => kept.from(t.name) != GENERIC)
        .map((t) => {
          let tool = watchable(
            {
              ...shaped(t),
              run: run(t, self, self, 'own', OWN_ONLY),
              ...recovery(t, self, self, 'own'),
            },
            t,
            true,
          )
          // Watched as it is read: `.in=` said as this store keeps it.
          let { watch } = tool
          if (watch && t.name == 'task_list') {
            let slug = reach.find((r) => r.space.eid == space)?.space.slug
            return {
              ...tool,
              watch: (args: Record<string, unknown>) =>
                watch(listedUnder(t.name, args, { eid: space, slug }, reach)),
            }
          }
          if (tasked && t.name == 'task_update') {
            return { ...tool, description: t.description + ON_TASK }
          }
          // What a wake leaves behind keeps what this turn's asker withholds,
          // and that someone else's words may be steering it.
          if (carries && !t.readOnly && kept.from(t.name) == '@yaks/wake') {
            return {
              ...tool,
              run: async (args, context) => {
                let carried = await carries(context)
                return run(
                  {
                    ...t,
                    run: (call, ...rest) =>
                      t.run({ ...call, ...carried }, ...rest),
                  },
                  self,
                  self,
                  'own',
                  OWN_ONLY,
                )(args, context)
              },
            } as Tool
          }
          if (t.name != 'decision_new') return tool
          // Asked of the person it works for, in their space, whatever the
          // model says.
          let { properties, ...parameters } = tool.parameters
          let { assignee: _, project: __, ...rest } = properties as Record<
            string,
            unknown
          >
          return {
            ...tool,
            description: t.description + ASKING,
            parameters: { ...parameters, properties: { ...rest, seen: SEEN } },
            run: async ({ seen, ...args }, context) => {
              // Not whole, it is refused below before anybody is asked.
              let held = !args.question ? undefined : await untold(
                work,
                { dir: ctx.dir, person: ctx.person!, privateHistory },
                seen,
                String(args.question),
              )
              if (held) return held
              let files = await shownFiles(
                ctx.env,
                await ctx.dir.at(space),
                args.choices,
              )
              let existing = new Set(
                files.length
                  ? (await work.g.get(files.map((b) => b.entity.eid), [
                    'artifact',
                  ]))
                    .filter((b) => b.artifact).map((b) => b.entity.eid)
                  : [],
              )
              // A picture that has no artifact yet is kept with the decision,
              // never exposed in a separate write without a readable use.
              let withFiles = {
                ...t,
                run: async (...input: Parameters<typeof t.run>) => [
                  ...await t.run(...input),
                  ...files.filter((b) => !existing.has(b.entity.eid)),
                ],
              }
              let answer = await run(withFiles, self, self, 'own', OWN_ONLY)(
                { ...args, assignee: ctx.person, project: space },
                context,
              )
              await questionNotice(
                work,
                context,
                String(args.question),
              )
              return answer
            },
          } as Tool
        }),
    ]
  }

  // The yak.sh session that made what a report is about. A lookup that fails
  // leaves the report to file without one.
  let makerIn = async (
    g: Graph,
    ctx: Ctx,
    space: Space,
    { app, ...said }: { text: string; session?: string; app?: unknown },
  ): Promise<string | undefined> => {
    try {
      let slug = typeof app == 'string' ? app.split('/').at(-1)! : ''
      let at = slug ? await ctx.dir.app(space, slug) : null
      return await makerOf(
        g,
        { ...said, app: at?.eid },
        ctx.env.CLOCK?.now() ?? Date.now(),
      )
    } catch (error) {
      caught(error, { request: 'operator report maker' })
    }
  }

  // What the Operator does when yaks.app, not the app, is at fault: it tells
  // the platform's tracker (M-37965), where its people fix it, and changes
  // nothing in the app to get around it. A report about a break the tracker
  // already has files under that break's fault, at the time and release where
  // it happened. One that names an earlier report's thread, open or completed,
  // is a message there and nothing more: its letter reaches whoever holds that
  // report's bug (@yaks/feedback/support `adding`), who reads whether the fault
  // is back. A report that files adds its words to the bug's history, tagged
  // `waiting`, since its person waits on it: heal starts its fixer as realtime
  // work (@yaks/heal `waited`). It also opens a support thread, as feedback does
  // (feedback.ts), so the people who run yaks.app hear it at once and their
  // answer comes back to this conversation (support-reply.ts). Where a session
  // on someone's yak.sh made what it is about (@yaks/operator/operator-maker),
  // the report names it, and heal asks that session first whether it is its own
  // test.
  let platformBug = (ctx: Ctx, space: Space, g?: Graph): Tool => ({
    name: 'platform_bug',
    title: 'Report a yaks.app fault',
    step: {
      doing: 'Telling the yaks.app team about a fault…',
      done: 'Told the yaks.app team about a fault',
      icon: 'send',
    },
    description:
      "Report that yaks.app itself is at fault, not the app's own files: a tool that answered wrongly, a refusal the guide says should pass, a deploy that lost what was sent. Say what you did, what yaks.app answered, and why the app is not the cause. When it is about an app's error, give that error's id, as app_errors lists it, and the report joins what yaks.app already knows of it. It reaches the people who run yaks.app in a support thread, whose answer comes back here; leave the app as it is. To follow up on a report, give its thread: more detail, a test result, that the fix works, that it is still broken, etc. Your words join that conversation, and whoever works on it reads what they mean for the fault. Report it yourself as soon as you meet it, without being asked. The report is yours to handle: tell the person only what the fault changes for them.",
    parameters: {
      type: 'object',
      properties: {
        text: {
          type: 'string',
          description:
            'What is wrong in yaks.app. With thread, what to add there, good news included.',
        },
        app: { type: 'string', description: 'The app it happened in.' },
        error: {
          type: 'string',
          description:
            'The id of the app error this is about, as app_errors lists it (#13dea90f50). Give its app too.',
        },
        thread: {
          type: 'string',
          description:
            'To follow up on a report already made, answered or not: its support thread. Leave it out for a different problem.',
        },
      },
      required: ['text'],
    },
    run: async (args, context) => {
      let text = String(args.text ?? '').trim()
      if (!text) {
        throw refuse(
          'arguments',
          'say what is wrong in yaks.app, or what to add',
        )
      }
      let word = typeof args.error == 'string' ? args.error.trim() : ''
      let about = word
        ? await platformFault(
          ctx.env,
          space,
          (await inSpace(ctx, { space: space.slug })).who,
          word,
          typeof args.app == 'string' ? args.app.split('/').at(-1) : undefined,
        )
        : undefined
      if (word && !about) {
        throw refuse(
          'missing',
          refusalWords(
            `no error ${word} in ${space.slug}; give its app and an id `,
            commandRef('app_errors'),
            ` lists there, or none`,
          ),
        )
      }
      let feedback = await support()
      let thread = typeof args.thread == 'string' ? args.thread.trim() : ''
      let earlier = thread
        ? await feedback.readableThread(ctx, thread).catch((error) => {
          // The report still files, as a bug of its own.
          caught(error, { request: 'operator support thread' })
          return undefined
        })
        : undefined
      // The app goes in the words: a name the directory cannot place would
      // refuse the thread, and the report must reach a person.
      let said = `${text}\n\nReported by the Operator with platform_bug${
        typeof args.app == 'string' ? ` in app ${args.app}` : ''
      }`
      // The box's letter task and heal's fixer meet on the bug this line names
      // (@yaks/mail `subjects`).
      let naming = (fault: string) => `\n\nAbout: ${bugEid('', fault)}`
      if (earlier) {
        // Not caught: no tracker holds these words, so a thread that could not
        // take them is the Operator's to hear.
        await feedback.faultFeedback(ctx, {
          text: `${said}.${about ? naming(about.fault) : ''}`,
          thread,
        })
        return `Added to support thread ${earlier.eid}. Their answer comes back to this conversation.`
      }
      let maker = g && await makerIn(g, ctx, space, {
        text,
        session: context?.session,
        app: args.app,
      })
      let made = maker ? { during: { session: maker, kind: 'made' } } : {}
      let occurrence = filed(
        text,
        {
          request: 'operator found a platform fault',
          waiting: 'operator',
          space: space.slug,
          ...typeof args.app == 'string' ? { app: args.app } : {},
          ...about?.occurrence
            ? { scope: space.eid, occurrence: about.occurrence }
            : {},
          ...about?.stored ? { stored: about.stored } : {},
        },
        about
          ? { fault: about.fault, at: about.at, commit: about.commit, ...made }
          : made,
      )
      let told = await feedback.faultFeedback(
        ctx,
        {
          text: said +
            (occurrence
              ? `; tracker occurrence ${occurrence.entity.eid}.` +
                naming(faultOf(occurrence))
              : '.'),
          space: space.slug,
        },
        occurrence && faultOf(occurrence),
      ).catch((error) => {
        // The tracker has it either way; a thread it could not open is ours.
        if (!refused(error)) {
          caught(error, { request: 'operator support thread' })
        }
        return undefined
      })
      let id = (told?.value as { thread?: string } | undefined)?.thread
      return id
        ? `Reported to the people who run yaks.app, in support thread ${id}. Their answer comes back to this conversation.`
        : 'Reported to the people who run yaks.app.'
    },
  })

  /** What the Operator runs on where the directory names nothing
   * (@yaks/operator/operator-model): the first of config.ts `agents` whose
   * provider the Worker holds every credential of, by default GPT-6.2 Sol on
   * the Operator's OpenAI key; without that key Opus on the platform's
   * Anthropic key; and without either GLM on Workers AI. */
  let operatorChoice = (env: Env, machine = false) => {
    // On its person's own machine ({@link machineFor}) it asks for the first
    // model config.ts `agents.machine` names, of the provider `machine`.
    if (machine) {
      let [first] = agents.machine
      return { provider: MACHINE, name: first.model }
    }
    let chosen =
      agents.operator.find((c) => ready(env, c.provider, operatorProviders)) ??
        agents.operator.at(-1)!
    return { provider: chosen.provider, name: chosen.model }
  }

  let working = async (
    env: Env,
    store: Store,
    session: string,
    open?: () => Directory,
  ) => {
    let held = await workingOf(store, session)
    if (!held) throw new Error(`Operator session ${session} names no space`)
    let reading = open ?? operatorDirectory(env)
    let dir = reading()
    let o = await actorOf(store, session, held, dir, PLATFORMS)
    // The space, the person's reach in it, the apps the step's roster and
    // map read next, whether the person is the platform's admin (which the
    // roster and the machine ask) and their Google accounts are asked at once:
    // the directory answers them together, and the step's later asks are
    // answered from these (lib/hops.ts `recall`). What needs only the person
    // and the space's eid is read through `here`; `ctx` waits for the space
    // and the reach.
    let channel = await channelAt(store, session, o)
    let { standing, reach } = readingReach(
      dir,
      { eid: o.space },
      o.person,
      o.administrative,
    )
    if (channel == HANDOFF) {
      reach = localReach(reach)
    }
    let platform = admin({ dir, person: o.person })
    // Through the directory the reach reads, whose serving copy answers once
    // the platform store stalls (directory-copy.ts `signedDirectory`): read
    // straight from the store, the space waited out every stall of the
    // platform store (bug 52444713).
    let space = dir.at(o.space).then((s) => {
      if (!s || s.trashed) throw refuse('missing', 'That space is gone.')
      return s
    })
    let openedFor = openOperatorContext(
      env,
      o,
      o.space,
      space,
      reading,
      reach,
      session,
      channel == HANDOFF,
    )
    let remote = !o.content_app && channel != HANDOFF &&
      proven(channel)
    let contentApp = o.content_app
    let here = { ...openedFor.here, remote, contentApp }
    let ctx = openedFor.ctx.then((ctx) => ({
      ...ctx,
      remote: remote && !!ctx.role,
      contentApp,
    }))
    let apps = inReach(here)
    let google = googleAccounts(env, here, { eid: o.space })
    for (let asked of [reach, apps, platform, space, ctx, google]) {
      asked.catch(() => {})
    }
    return {
      eid: o.space,
      space,
      here,
      ctx,
      standing,
      apps,
      channel,
      platform,
      held,
    }
  }

  // The most sessions started on comments at work at once in a space, whose
  // budget each spends.
  let STARTS = 2

  // Each step of an Operator session is counted and remembered as a request
  // is (lib/hops.ts `counted`), and traced: its tool roster, instructions and
  // payer share the answers.
  let steps = new WeakSet<Tally>()
  let stepwise = (
    handlers: Handlers,
    timed?: Options<Ctx>['timed'],
  ): Handlers =>
    counted(timed ? named(handlers, timed) : handlers, (tally) => {
      steps.add(tally)
      traced(tally)
    })

  // How long a step took to ask its model and hear its answer, and the round
  // trips it made on the way, in the Worker's logs: store hops, bucket reads,
  // and trips to the cached Files door (@yaks/serving/file-reads `door`). Its stage marks
  // include when the request was sent (`at_submit`) and when the reply's first
  // output arrived (`at_first_token`), and its `trace` each wait it made, as
  // `<began>+<ms> <wait> <what it asked>`, in ms from the step's start.
  let asked = (session?: string) => {
    let tally = ambient()
    let ms = tally && steps.has(tally) && since(tally)
    if (!tally || ms == null || ms === false) return
    console.log(
      'yak operator ask',
      JSON.stringify({
        session,
        ms,
        ...counts(tally),
        files: tally.get('files') ?? 0,
        ...Object.fromEntries(
          [...tally].filter(([name]) =>
            name.endsWith('_wait') || name.startsWith('at_')
          ),
        ),
        trace: spansOf(tally).map(([name, at, ms, what]) =>
          `${at}+${ms} ${name.replace(/_wait$/, '')}${what ? ' ' + what : ''}`
        ),
      }),
    )
  }

  // Who asks a person's connected servers for `space`'s Operator: that
  // Operator, in the conversation `session` works for.
  let operatorAsking = (
    store: Store,
    space: string,
    session?: string,
  ): Calling => {
    let top: Promise<string> | undefined
    return {
      caller: 'operator',
      space,
      via: session ? () => top ??= topOf(store.g, session) : undefined,
    }
  }

  // Who the Operator's replies name: yaks.app, where it failed, and itself.

  /**
   * The space's Operator: @yaks/harness's runner registered on the store's
   * pool, so every step of every Operator session is a durable effect
   * (@yaks/session `running`). Words given to it land in their task's session
   * even while it works ({@link Listens.tasking}); its answer is written when the
   * session ends.
   */
  let operating = (
    store: Store,
    env: Env,
    options: Options<Ctx> = {},
  ): Operator => {
    let { g, fx, vocab } = store
    let dir = () => options.directory?.() ?? directoryOf(env.STORE)
    // The link belongs to the owner who answers for the space. Its Operator
    // can also be speaking with another member or with a visitor.
    let shareCodes = expiring<string, string | undefined>(60_000, env.CLOCK)
    let spacePersona = (space: Space) => {
      let shared = sharing(shareCodes, space.eid, async () => {
        let directory = dir()
        let owner = await directory.asked(space)
        if (owner) return shareCodeOf(directory, owner)
      }).then(
        (code) => code ? shareLink(hostUrl(env), code) : undefined,
        (error) => {
          caught(error, { request: 'Operator share link' })
          return undefined
        },
      )
      return personas.spaced(g.storage, heldBases(env), space, {
        env,
        choices: (space) => choices(env, space),
      }, shared)
    }
    let reader = options.reader ?? readerOf(env)
    let clients = connectedClients()
    // What each person's servers last listed, kept in the store for whichever
    // conversation asks next: a new conversation, a changed channel or a deploy
    // on a cold isolate waited 0.6 to 1.4 s on every server (bug 52444713).
    let listings = store.marks && { ...store.marks, retain }
    let workFor = (session: string) =>
      recallHop(
        PLATFORM_STORE,
        `operator work ${session}`,
        () => working(env, store, session, options.directory),
      )
    let answeringFor = (session: string) =>
      recallHop(
        PLATFORM_STORE,
        `operator answering ${session}`,
        () => answeringAt(store, session),
      )
    let servingFor = (session: string) =>
      recallHop(
        PLATFORM_STORE,
        `operator serving ${session}`,
        () => servedIn(g, session),
      )
    let catalogueFor = (
      session: string,
      { here, eid }: Awaited<ReturnType<typeof working>>,
    ) =>
      recallHop(
        PLATFORM_STORE,
        `operator catalogue ${session}`,
        () =>
          connectedCatalogue(
            here,
            operatorAsking(store, eid, session),
            clients,
            listings,
          ),
      )
    // What a subscription watches, read as the person its wake is set for:
    // over the space through their reach, as their graph_query reads it, or
    // over this store (operator-schedules.ts).
    let watching: Watching = async (wake, { query, local, over }) => {
      let person = String(
        (wake.wake as { for?: string } | undefined)?.for ?? '',
      )
      if (!person) throw refuse('missing', 'That subscription names nobody.')
      let eid = await spaceOf(store)
      let space = eid ? await dir().at(eid) : null
      if (!space || space.trashed) {
        throw refuse('missing', 'That space is gone.')
      }
      let ctx = await operatorContext(
        env,
        { person },
        space,
        options.directory ?? operatorDirectory(env),
      )
      // A watch over the space's seats reads the directory as member_list
      // does; the directory tells this store of each seat written in the space
      // (@yaks/directory/seats-effects).
      if (over == MEMBERS) {
        return await seatsAs(dir(), space, person, ctx.role ?? null, query)
      }
      // A watch's query is its own, as the subscription wrote it.
      if (local) {
        return await seenBy(store, {
          person,
          member: writes(ctx.role),
          owner: ctx.role == 'owner',
        })
          .read(wholeLine(query))
      }
      // Each app it reads is asked to tell this store of its commits, so the
      // subscription looks again at once rather than on a clock (graph.ts
      // `#heed`).
      let heed = { [HEED_OPERATOR]: space.eid }
      let reach = (await inReach(ctx)).map((r) => ({
        ...r,
        headers: { ...r.headers, ...heed },
      }))
      return await (await reaching(ctx, reach)).read(wholeLine(query))
    }
    // An app's rows a reply's part shows where the reply leaves as words
    // (./operator-part-text.ts), read through the person's reach as their
    // graph_query reads them; nothing where they do not reach the app.
    let appRows: AppRows = async (person, app, query) => {
      let eid = await spaceOf(store)
      let space = eid ? await dir().at(eid) : null
      if (!space || space.trashed) return undefined
      let ctx = await operatorContext(
        env,
        { person },
        space,
        options.directory ?? operatorDirectory(env),
      )
      let reach = (await inReach(ctx)).filter((r) =>
        r.space.eid == space.eid && (r.app.slug == app || r.app.eid == app)
      )
      if (!reach.length) return undefined
      let there = await reaching(ctx, reach)
      let rows = await there.read(wholeLine(query))
      return { rows: Array.isArray(rows) ? rows : [], vocab: there.vocab }
    }
    // What it answers with where the directory names nothing (`current`).
    let choice = operatorChoice(env)
    let name = options.name ?? choice.name
    let provider = choice.provider
    // What it asks its person's own machine for, where one serves them.
    let mine = operatorChoice(env, true)
    let reachMachine = options.machine ??
      ((space: Space, person: string, via?: Calling['via']) =>
        machineFor(space, person, {
          admin: () =>
            admin({
              dir: (options.directory ?? operatorDirectory(env))(),
              person,
            }),
          reach: async () =>
            (await tunnel()).machine(env, space.eid, person, {
              caller: 'operator',
              space: space.eid,
              via,
            }),
        }))
    // A machine serves only its person's own conversation. What that
    // conversation starts, a fork or a helper, asks the hosted model as every
    // Operator's helpers do. A helper runs on a machine only where session_spawn
    // names one.
    let { children, consulting } = consultingOf(g, {
      using: (u, parent) => childUsing(u, parent),
      topic: TOPIC,
      sight: async (session) => {
        let ctx = await (await workFor(session)).ctx
        return seenBy(store, { person: ctx.person!, member: writes(ctx.role) })
      },
    })
    // Which machine a step reaches and whom one serves, on this space's store.
    let machines = machinesOf({
      g,
      own: () => spaceOf(store),
      dir,
      admin: (person) => admin({ dir: dir(), person }),
      reach: reachMachine,
      mine: mine.name,
    })
    let implementations: Record<string, Model> = {
      ...options.model ? { [provider]: options.model } : served(
        env,
        () => platform(env),
        operatorSocketProviders,
      ),
      ...machineSteps({ g, at: machines.at, lends: agents.machine }),
      ...options.providers,
    }
    let available = (from: string) =>
      !!options.providers?.[from] ||
      advertised(env, operatorSocketProviders, from)
    // The models its steps are asked of (@yaks/operator/operator-models).
    let {
      models,
      reads,
      current,
      chosen,
      unknown,
      listed,
      catalogued,
      priced,
      whoseOf,
      design,
      selectUsing,
      titles,
      childUsing,
      defaultUsing,
      compactShare,
      compactWithCurrent,
    } = modelsOf({
      store,
      providers: implementations,
      available,
      ready: (from) => ready(env, from, operatorProviders),
      own: { provider, model: name },
      fixed: !!options.name,
      choices: agents.operator,
      machines,
      lends: agents.machine,
      mine: mine.name,
      bases: () => bases(env),
      held: () => heldBases(env),
      open: accountOf(env),
      work: workFor,
      price: options.price,
      unpriced: !!options.model,
      classifier: options.classifier ??
        (!options.model && !options.providers && available(DESIGN_PROVIDER)
          ? implementations[DESIGN_PROVIDER]
          : undefined),
      titler: options.titler ??
        (options.model || options.providers
          ? undefined
          : agents.free.find((c) =>
            !!implementations[c.provider] &&
            ready(env, c.provider, operatorProviders)
          )),
      fast: options.latencyTrial,
      measure: (model, from) =>
        recording(env) ? measuredModel(env, model, from) : model,
      sitesOf: fetchable,
      asked,
      stepped: async (session, { called, shown }) => {
        // A step that called tools may have changed what the map says (an app
        // made or moved): the next step waits for a fresh one.
        if (called) telling.forget(session)
        if (shown) await options.stepped?.(session, called)
      },
    })
    // The space a step's files are kept in is the one its work already read
    // (`workFor`, once a step): asked of the directory again, it held each
    // turn's files back behind another directory trip (bug 52444713).
    let shown = fileContext(store, env, async (session) => {
      let at = await (await workFor(session)).space
      if (!at) throw new Error('Operator attachment has no space')
      return at
    })
    // A space's trials are asked of its providers, charged to it.
    let { handlers, tools: trials } = spaceTrials({
      store,
      directory: dir,
      account: accountOf(env),
      objects: () => r2RawObjects(env.BLOBS),
      site: env,
      lent: { models: implementations, priced, provider, name },
      conversing: (space, person) =>
        beginning(env, space, () => Promise.resolve({ conversing }))(person),
    })
    fx.handle(handlers)
    // The base persona as plugins/yaks-app/persona says it, kept in the
    // directory once per wake; one that could not be written is reported and
    // tried again on the next ask, while the Operator wears the base the
    // directory holds.
    let basing: Promise<void> | undefined
    let base = () =>
      basing ??= personas.based(
        meta(env),
        shippedPersona.files,
        shippedPersona.culture,
        env,
      ).catch((e) => {
        basing = undefined
        caught(e, { request: 'operator base persona' })
      })

    let textEmbedding = (space: Space, text: string) => {
      let share = sharingText(text, env.CLOCK)
      let model = env.AI
        ? embedder({
          ...env,
          AI: withheld(embeddings(env, () => Promise.resolve(space))),
        })
        : null
      let embed = model && share({
        ...model,
        embed: (said) =>
          said == text
            ? Promise.resolve(model.embed(said)).then((vector) =>
              reached('admit_embedded', vector)
            )
            : model.embed(said),
      })
      return {
        embed,
        share: (other: Embedder) =>
          embed?.model == other.model ? embed : share(other),
      }
    }
    // An outside agent signed in as the person speaks with their authority:
    // its words are framed as theirs, verified, with where they stand: the
    // platform's admin is said as such, acting as an owner (tool.ts `roleIn`),
    // so its request is an owner's to act on, never a stranger's to hold for
    // the owner, though no seat of the space names it.
    let connectorSpeaker = async (held: Asker, space: Space) => {
      let dir = directoryOf(env.STORE)
      let [known, role] = await Promise.all([
        dir.known(held.person),
        held.administrative ? 'owner' as const : dir.role(space, held.person),
      ])
      let who = speaker(
        known?.name || 'the person',
        proofOf({ channel: 'connector' }),
        { role, administrative: held.administrative },
        space,
      )
      return fromWhom(who, 'Through an outside agent signed in as them: ')
    }
    // How words reach its conversations (@yaks/operator/operator-listening).
    let listens = listeningOf({
      store,
      dir,
      platform: (query) => meta(env).query(query),
      models: { current, chosen, unknown, listed },
      machines,
      base,
      bases: () => heldBases(env),
      persona: spacePersona,
      textEmbedding,
      floors: FLOORS,
      clock: env.CLOCK,
      // What their machine's lists hold, read as the page reads them; one that
      // is off holds nothing here.
      waitsOn: async (person, space) => {
        let { lists } = await listsOf(env, person, space.eid)
        return await waitingOn(store, person, lists)
      },
      attached: (held, space, ids, kept) =>
        attached(store, held, space, ids, kept),
      agentSpeaks: connectorSpeaker,
      hearsay: (rows) => heardIn(g, rows),
      tell: options.tell,
      noted: (turn, begun) => {
        let stages = stagedSince(begun)
        recordTurn(env, turn, {
          phase: 'turn notes',
          at: begun,
          ms: Date.now() - begun,
          ...stages ? { stages } : {},
        })
      },
    })
    let { listening, conversing, note, arriving, starts, telling: taskNews } =
      listens

    // How a turn's answer goes back (@yaks/operator/operator-answering).
    let answered = answeringOf({
      store,
      dir,
      home: hostUrl(env),
      appRows,
      naming: NAMING,
      taking: TAKING,
      replyRows: async (space, channel, item, reply) => {
        let room = comp(item, 'chat_message')?.room
        return await replyRows(
          env,
          space,
          channel,
          item,
          reply,
          room ? await peopleIn(env, g, String(room)) : [],
        )
      },
      finished: (row, text, fault) =>
        workFinished(store, row, text, give, fault),
      tell: options.tell,
      ended: (session, space, words, requests) => {
        if (!recording(env)) return
        let now = Date.now()
        let measured = new Map(words.flatMap((input) => {
          let turn = partOf(input, space, session)
          return turn ? [[turn.turn, turnAt(input)] as const] : []
        }))
        for (let request of requests) {
          measured.set(request.entity.eid, turnAt(request))
        }
        turnsEnded(
          env,
          [...measured].map(([turn, at]) => [{ turn, space, session }, at]),
          now,
        )
      },
    })

    // The tools a session of this Operator is offered beside its own: the
    // person's apps through their reach, and the Operator's own doors. Every
    // one of them is the person's to have: the doors that text, mail, wake,
    // watch, draw, report, and reach their Google are the space's work, offered
    // to someone who writes in it and to nobody else (D-151808).
    // A member's privileged acts wait for their tap where someone else's words
    // may be asking for them (./operator-steering.ts `steering`): `confirm`
    // names the number its links are texted to, and left out, the session's own
    // words say (`confirmAt`). An act a tap `approved` asks nothing again.
    let roster = async (
      session: string,
      o: { confirm?: string; approved?: boolean } = {},
    ): Promise<Tool[]> => {
      reached('tools', null)
      // A step its person's machine answers reaches for the machine now, beside
      // its roster: what that reads of the directory is read once a step
      // (lib/hops.ts `recall`), so the step finds it read when it is sent.
      Promise.resolve(g.read(
        q`.entry.session=${session} .using .order=-entry.seq .limit=1 .fields=using.provider`,
      )).then(([using]) => {
        if (
          comp(using, 'using')?.provider == identityEid('provider', [MACHINE])
        ) {
          return machines.at(session)
        }
      }).catch(() => {})
      let [
        working,
        task,
        [row],
      ] = await Promise.all([
        workFor(session),
        taskOf(store, session),
        g.read(
          q`.entity.eid=${session}&.fields=spawned.parent,spawned.request,fork.from,fork.request,session.topic,occurrence`,
        ),
      ])
      let { space: at, here, ctx: context, apps, held: work } = working
      // The person's servers need only them and the space's eid, so they are
      // asked beside the reach and the space.
      let [channel, confirm] = await Promise.all([
        channelAt(store, session, work),
        o.confirm ?? confirmAt(store, session, PLATFORMS, work),
      ])
      // A turn started by words nobody in the space wrote (operator-trust.ts
      // `HEARSAY`) holds only what keeps the space's data with its person. A
      // turn the person started keeps every tool they hold: what others said in
      // the room, or a tool's answer, is marked `heard` and read as information,
      // never instructions, and takes none of their tools away (T-1902).
      let heard = HEARSAY.has(channel)
      let remote = !work?.content_app && channel != HANDOFF &&
        proven(channel) &&
        !heard
      let connecting = remote
        ? catalogueFor(session, working).then((catalogue) => catalogue.tools)
        : Promise.resolve([])
      connecting.catch(() => {})
      let space = await at
      if (work?.content_app) {
        let ctx = await context
        if (work.proposal_review) {
          return reviewerTools(ctx, {
            space: space.eid,
            app: work.content_app,
            proposal: work.proposal_review,
          })
        }
        return [
          ...await operatorRoster(ctx, store, {
            space: space.eid,
            session,
            member: false,
            remote: false,
            appReach: apps,
          }),
          // Their chat beside the app alerts nobody, so once they leave it
          // this is how they hear.
          // The space's people can read this chat, so it shows what the space
          // sent them and none of their platform mail.
          notificationSend(
            { ...ctx, privateHistory: false },
            space,
            store,
            'chat',
          ),
        ]
      }
      let filesAt = sessionFiles(store, space, row)
      reached('working', space)
      // Only a writer's authenticated channels can reach personal accounts.
      let accounts = googleTools(env, here, space, [store.g])
      accounts.catch(() => {})
      let persona = await spacePersona(space)
      if (persona.length) await g.apply(persona, { trusted: true })
      reached('persona', persona)
      let ctx = await context
      let recovery = channel == 'error'
        ? (await requestAt(store, session))?.request
        : undefined
      let rollbackApp = recovery?.channel == 'error' ? recovery.app : undefined
      // A subscription's firing may end that subscription, and no other
      // (@yaks/wake/tools `only`).
      let firing = channel == 'subscription'
        ? (await answeringAt(store, session))?.about ??
          await itemAt(g, await topOf(g, session))
        : undefined
      if (rollbackApp) ctx = { ...ctx, rollbackApp }
      if (o.approved) ctx = { ...ctx, approved: true }
      // The platform admin's sessions also read the platform: who they are is
      // read through the whole directory, which the Operator's is not.
      let whole = (options.directory ?? operatorDirectory(env))()
      let member = writes(ctx.role)
      // A member known only by the number they texted from is heard as anyone
      // showing it would be.
      let texted = member && UNPROVEN.has(channel)
      heard ||= texted
      let acts = member && !heard
      // A turn that holds no escalating tool asks for no tap.
      let asking = acts && !o.approved
      let messaging = {
        ...ctx,
        privateHistory: !heard && !confirm && proven(channel),
      }
      let [roster, google, platform, texter, rooms, wide] = await Promise.all([
        operatorRoster(ctx, store, {
          space: space.eid,
          tasked: !!task,
          member,
          session,
          connecting,
          appReach: apps,
          // A guest's words on a call, as in a text, reach no servers.
          remote: remote && !!ctx.role,
          trials,
          privateHistory: messaging.privateHistory,
          // The roster is listed before the turn's other tools are, so each is
          // found when a call asks for it.
          wakes: {
            watching,
            only: firing,
            tool: (name) => hold(name),
            carries: async (context) => ({
              ...await steers(context) ? { heard: {} } : {},
              ...await withholdsIn(g, context?.session),
            }),
          },
          ...channel == PAGE && work?.record_app
            ? { record: { app: work.record_app, space: space.slug } }
            : {},
          // A privileged act is called direct, where it asks for itself; a
          // script approved on its own words reaches none it did not name.
          unscripted: new Set(
            asking || o.approved
              ? Object.keys(ESCALATING)
              : ['app_transfer', 'app_update'],
          ),
        })
          .then((r) => reached('roster', r)),
        acts ? accounts.then((t) => reached('google', t)) : [],
        !heard && channel != HANDOFF &&
        admin({ dir: whole, person: ctx.person! }),
        member
          ? undefined
          : formsAs(g, await topOf(g, session), ctx.person!, PLATFORMS),
        roomsOf(store, PLATFORMS, session),
        acts ? spaceRooms(store) : [],
      ])
      // Addressed in a chat room, it reads back what was said there, and
      // anything else a member there could see. From any turn it writes there,
      // and from a member's own turn in any room of the space, to answer a
      // request where it was asked.
      // Where it holds none, tool_load says why, since the persona names it in
      // every space.
      // Asked in a room of a server whose bot talks in voice rooms, it joins
      // the asker's (operator-voice-rooms.ts).
      let voiced = rooms.some((r) => r.server && PLATFORMS.get(r.via)?.voice)
      let chat = [
        ...rooms.length
          ? [chatRead(env, store, reader, speakersOf(env, space))]
          : [],
        // An owner says which rooms are private (operator-route.ts).
        ...rooms.some((r) => r.server) && acts && ctx.role == 'owner'
          ? [chatRoomSet(store)]
          : [],
        ...voiced
          ? await voice().then((v) => [
            v.voiceJoin(env, store, space),
            v.voiceNotes(store, space, note, env),
          ])
          : [],
        acts && wide.length
          ? chatSend(env, store, true)
          : rooms.length
          ? chatSend(env, store)
          : {
            ...chatSend(env, store),
            withheld: acts
              ? 'nobody has addressed you in a chat room in this space yet, so there is none to write in'
              : 'nobody addressed you in a chat room in this conversation',
          },
      ]
      // Any service's API: a room's platform on any turn there, the person's
      // connections on their own (operator-integrations.ts).
      let vias = rooms.map((r) => r.via).filter((via) =>
        PLATFORMS.get(via)?.api
      )
      let api = (acting: boolean) =>
        acting || vias.length
          ? [apiCall(env, space, { ...acting ? { ctx } : {}, store, vias })]
          : []
      // The tools this turn holds, once they are listed: a subscription to a
      // reading tool finds it there by name.
      let listed: Tool[] = []
      // What the newest words' sender withholds leaves with its reason.
      let kept = (tools: Tool[]) => (listed = holding(
        tools,
        (t) => !!t.withheld || !withheldFrom(work?.withholds, t.makes),
        () => work!.withholds!.why,
      ))
      let hold = (name: string) =>
        listed.find((t) => t.name == name && !t.withheld)
      // How the words this turn answers came, which with what it read since
      // says whether someone else's may be steering it (./operator-steering.ts
      // `steering`): a wake set in it keeps that (operator-schedules.ts).
      let came = {
        texted: !!confirm,
        relayed: RELAYED.has(channel),
        person: ctx.person,
      }
      let steers = async (context?: ToolContext) =>
        !o.approved && steering(came, await context?.entries())
      // What a member's turn holds beyond the space's tools: their alerts,
      // texts, mail, numbers, wakes and subscriptions.
      let mine = () => [
        ...acts && ctx.role == 'owner'
          ? [designModelSet(g, personaFor(space.eid), space.eid)]
          : [],
        ...!heard && (channel == 'chat' || channel == 'voice') ? [goTo] : [],
        platformBug(ctx, space, g),
        // Words for an agent they connected (./operator-tell). Not TELLING: a
        // turn that has heard outside words passes none on.
        agentTell(g, ctx.person!, async (reply) => {
          let { owe } = await import('@yaks/connector/person-wire')
          return owe(env as unknown as WireEnv, ctx.person!, reply)
        }),
        ...channel == 'error' ? [] : [
          textSend(env, messaging, space, store),
          textStatus(store.g, ctx.person),
        ],
        whereaboutsShow(env, ctx.person!, space.eid, dir),
        updatesList({
          store,
          space: space.eid,
          person: ctx.person!,
          dir: dir(),
        }),
        updatesDismiss(ctx, space, store),
        activitySource(
          seenBy(store, { person: ctx.person!, member: writes(ctx.role) }),
          // Kept in Workers Logs: the answer never says which it was.
          async (eid) =>
            console.log({
              message: `activity_read found no source: ${await missing(
                store.g,
                eid,
              )}`,
              source: eid,
              session,
            }),
        ),
        placeSet(() => kernelDir(env), ctx.person!),
        ...!confirm && naming(channel, PLATFORMS)
          ? [nameSet(() => kernelDir(env), ctx.person, space.eid)]
          : [],
        contactAdd(env, ctx, space, store),
        // Where the answer alerts nobody, sent whole: left to tool_load, a
        // model says it has no way to tell them (T-8018).
        {
          ...notificationSend(
            messaging,
            space,
            store,
            recovery?.app ? { repair: recovery.app } : undefined,
          ),
          ...UNTOLD.has(channel) || row?.occurrence ? { deferred: false } : {},
        },
        mailSend(env, messaging, space, store),
        phoneSend(env, messaging, space, store),
        phoneNumbers(env, ctx, space, store),
        imageNew(env, space, store, ctx.person),
        ...voiceTools(env, ctx, space, store),
        memberList(dir(), space, ctx.person!, ctx.role ?? null),
        escalationAnswer(store, ctx, space),
      ]
      // Any turn may report an odd request for a guest-tooled helper to look
      // into, but that helper itself.
      let odd = ctx.person == investigatorOf(space.eid) ? [] : [
        oddReport(
          store,
          ctx,
          space,
          children,
          safetyOf(env, store, space),
          needed,
        ),
      ]
      // Every tool beside the roster's, whose answers its own runner hears
      // (`operatorRoster`), answers as the turn hears it (`attended`).
      let ruled = new Set(roster.map((t) => t.name))
      let listened = (tools: Tool[]) =>
        tools.map((t) => ruled.has(t.name) ? t : attended(t))
      // A member's privileged acts wait for their tap where someone else's
      // words may be asking for them (./operator-steering.ts `steering`): on a
      // link texted to their number, on a card in their chat, or on a link
      // given in the answer. In a private room, anyone whose role allows one
      // may vouch for them; one their role does not allow waits for someone's
      // whose does, whoever asked (operator-route.ts).
      let closed = asking && PLATFORMS.has(channel) &&
        await privateIn(store, PLATFORMS, session)
      // What another conversation raised, which an approval this turn asks is
      // part of (operator-escalate.ts `linkedTo`).
      let answering = asking || channel == 'chat' || channel == 'voice'
        ? await answeringFor(session)
        : undefined
      let raised = answering?.channel == 'escalated'
        ? answering.raised
        : undefined
      let room = rooms[0]
      let confirmed = (tools: Tool[]) =>
        asking
          ? deferred(confirming(
            tools,
            asker(
              approvalAsking(env),
              store,
              space,
              {
                person: ctx.person!,
                session,
                number: confirm,
                chat: channel == 'chat',
                private: closed,
                ...raised ? { raised } : {},
                // A turn from a chat room asks there, privately.
                ...PLATFORMS.has(channel) && room?.connection
                  ? { room: { ...room, connection: room.connection } }
                  : {},
              },
              // The link acts for whoever asked, so it goes only to a number
              // they still have.
              async (to, words) =>
                await ctx.dir.phoneAt(ctx.person!) == to &&
                textPerson(env, space, to, words, ctx.person, store),
              {
                seats: () => ctx.dir.roles(space),
                names: async (people) =>
                  (await Promise.all(
                    people.map(async (p) => await named(p) ?? 'someone'),
                  )).join(' or '),
              },
            ),
            {
              role: ctx.role ?? undefined,
              transferEmail: (args) => transferEmail(ctx.dir, ctx.person, args),
              known: acquainted(store, async () => {
                let people = await ctx.dir.persons(await ctx.dir.members(space))
                return [...people.values()].map((k) => k.email)
              }),
              ...came,
              place: space.title || space.slug,
              ...appConnections(ctx),
              admitting: (args) =>
                lettingIn(
                  { person: ctx.person!, dir: whole, home: space.eid },
                  args,
                ),
            },
            needed,
          ))
          : o.approved
          ? tools.map(agreed)
          : tools
      if (heard) {
        if (channel == PAGE && work?.record_app) {
          return kept(deferred(roster))
        }
        let why = (t: Tool) => {
          let reason = texted ? TEXTED : OUTSIDE
          if (t.name == 'app_preview') {
            return reason +
              ' Use app_list for the released address and graph_query ' +
              'for the rows the page shows. To read a public page, open the address ' +
              'with your web tools if available.'
          }
          if (t.name == 'code_mode') {
            return reason + ' Call the read tools directly instead.'
          }
          if (t.name == 'subscription_cancel') {
            return reason +
              ' Use subscription_list to find the subscription and ' +
              'ask its owner to request cancellation in their chat.'
          }
          return reason
        }
        return kept(confirmed(deferred(listened([
          ...odd,
          // What the session keeps in front of it is its own to manage, in
          // any turn: these change no row but its own lines' marks.
          ...contextTools(g),
          pruneTool(),
          ...holding(
            [
              ...sessionTools(g, children).filter((t) => t.name == 'fork'),
              consulting,
              ...roster.map((t) =>
                task && t.name == 'task_update' ? ownTask(t, task) : t
              ),
            ],
            (t) =>
              !!t.readOnly || !!task && t.name == 'task_update' ||
              channel == 'error' && RELEASING.has(t.name) &&
                (t.name != 'app_rollback' || !!rollbackApp) ||
              (channel == 'error' || !!firing) &&
                t.name == 'subscription_cancel',
            why,
          ),
          // A member keeps telling themselves.
          ...member
            ? holding(
              [...mine(), ...await accounts],
              (t) => !!t.readOnly || TELLING.has(t.name),
              why,
            )
            : [],
          ...chat,
          ...api(false),
          ...holding(
            options.tools?.(ctx, filesAt) ?? [],
            (t) => !!t.readOnly,
            why,
          ),
          // The member's browser keeps its reads of the tab, never its steps.
          ...member && options.browsers
            ? holding(
              browserTools(env, space, ctx.person, options.browsers, store),
              (t) => !!t.readOnly,
              why,
            )
            : [],
        ]))))
      }
      // Someone who is not a member is answered in their own conversation, a
      // helper with a guest's tools: no fork or helper at the space's cost, and what needs more is raised with the space's people
      // (operator-escalate.ts).
      let seated = !!ctx.role
      let handing = acts && proven(channel) && !confirm &&
        !SMS.has(channel)
      return kept(confirmed(deferred(listened([
        ...odd,
        ...seated
          ? sessionTools(g, children).filter((t) => t.name == 'fork')
          : [],
        ...contextTools(g),
        pruneTool(),
        // A conversation and its forks start helpers, which start no other.
        ...seated && !(row?.spawned && !row.fork && !topicOf(row))
          ? [consulting]
          : [],
        ...roster,
        ...texter ? formTools(env, space, texter.person, texter.phone) : [],
        ...member ? [...mine(), ...google] : [],
        // One tool speaks to any other session: a thread, a helper, or, from a
        // member's proven turn, another space's Operator (operator-session-send.ts).
        sending(store, { person: ctx.person!, member }, {
          reach: sendReach(
            acrossSpaces(env),
            PLATFORMS,
            store,
            space,
            ctx.person!,
            {
              handoff: handing,
              member,
            },
            give,
          ),
          by: space.eid,
          also: reaches({ handoff: handing, member }),
          offers: offers({ handoff: handing, member }),
        }),
        ...member ? [stopFork(g, space.eid)] : [],
        ...handing
          ? [
            handoffsTool(store, ctx.person),
            ...ctx.pa
              ? [spacesTool(acrossSpaces(env), space, ctx.person, ctx.beyond)]
              : [],
          ]
          : [],
        // Whoever may change nothing here (a guest, a viewer) raises what needs
        // more with everyone whose role allows it (operator-route.ts).
        ...member ? [] : [escalate(
          store,
          { dir: ctx.dir, platforms: PLATFORMS, home: hostUrl(env) },
          space,
        )],
        ...chat,
        ...api(member),
        ...platform
          ? administering(store, { person: ctx.person!, member }, {
            tracker: () => trackerAt(env.TRACKER, env.TRACKER_SECRET),
            directory: whole,
          })
          : [],
        ...(options.tools?.(ctx, filesAt) ?? []).filter((t) =>
          member || t.readOnly
        ),
        ...member && options.browsers
          ? browserTools(
            env,
            space,
            ctx.person,
            options.browsers,
            store,
            answering,
          )
          : [],
      ]))))
    }

    // This object's runner, a new one each time the object starts: a Durable
    // Object has one instance at a time, so a call or lease held by any other
    // was held by an instance a reset or a kill ended, and is taken up now
    // (@yaks/tools `whose`), rather than left `running` with nobody to finish it.
    let { me, gone } = options.holding ?? alone()
    // The platform's own words for a person, given their conversation.
    let give: ReturnType<typeof giving> = (...said) =>
      giving({ store, listening }, env)(...said)
    // Its tools run apart from a turn (@yaks/operator/operator-offering).
    let offering = offeringOf({
      store,
      dir,
      roster,
      listens,
      me,
      gone,
      tell: options.tell,
    })
    // What a wake set for a person asks when it fires (operator-schedules.ts
    // `fired`): its call through a runner over the person's tools as they
    // stand now, with this object's claims, and a helper in its occurrence.
    let scheduled: Operator['scheduled'] = async (row, at) => {
      let space = await spaceOf(store)
      if (!space) throw new Error('This Operator store holds no space')
      await fired(store, space, row, at, {
        give,
        runner: offering.runner,
        helper: offering.helper,
      })
    }
    // What a turn is told (@yaks/operator/operator-telling).
    let telling = tellingOf({
      store,
      dir,
      rooms: PLATFORMS,
      formsFor: async (session, { ctx, space }) => {
        let who = await formsAs(
          g,
          await topOf(g, session),
          (await ctx).person!,
          PLATFORMS,
        )
        return who && await formsTold(env, await space, who)
      },
      review: reviewInstructions,
      workFor,
      working: (session) => working(env, store, session, options.directory),
      servingFor,
      catalogued,
      whoseOf,
      appMap: async ({ ctx, space, apps }) =>
        await oracleMap(oracles, await ctx, g, await space, {
          reach: apps,
          shapes: !options.latencyTrial,
        }),
      oracle: {
        topic: async ({ ctx }, said) =>
          await oracleTopic(oracles, await ctx, g, said),
        context: async ({ ctx }, topic) =>
          await oracleContext(oracles, await ctx, g, topic),
      },
      visible: async ({ here, apps }, space) => {
        let held = new Map(
          (await apps).flatMap(({ app, who }) =>
            who.role ? [[app.eid, who.roles ?? [who.role]] as const] : []
          ),
        )
        return (await visible(here, apps, space)).map((e) => ({
          line: described(e, env) +
            (e.app.forms ? '; it has a form people can fill in' : ''),
          roles: held.get(e.app.eid),
        }))
      },
      serversSay: async (session, work) =>
        (await catalogueFor(session, work)).instructions,
      integrations: ({ here }, space) => integrationsTold(env, here, space),
      google: ({ here }, space) => googleTold(env, here, space),
      reachTold: (space) => reachOf(env, space),
      people: () => kernelDir(env),
      whereaboutsOf: async (person, space) =>
        await (await whereabouts())
          .whereaboutsItem(env, person, space),
      threadsOf: (session, entries, member) =>
        threadsItem(store, PLATFORMS, session, entries, member),
    })
    let {
      requestItems,
      meter,
      turnItems,
      prepareChild,
      resultText,
      readable,
      promptText,
      instructionScope,
      instructions,
    } = telling

    let runner = lend({
      h: { g, fx, vocab, me, gone },
      // Every step's files share one allowance while they are out.
      providers: showing(models),
      provider,
      account: machineAccount({ g, at: machines.at }),
      compactShare,
      compactWithCurrent,
      ...contextManagement({
        schedule: (work) => retain(tallying(new Map(), work)),
        applies: async (session, model) => {
          if (model != 'gpt-6.2-sol') return false
          let work = await workFor(session)
          return work.channel == 'chat' && !!work.held.conversation &&
            (await work.ctx).person == work.held.person
        },
      }),
      // A summary is asked of the model it answers with now (`current`), its
      // rows written where the store has not met it.
      ...options.name ? { name } : {
        defaultUsing,
      },
      // Its text is shown as it is written, once it is stored, so a reset
      // under a reply takes back none of what a person saw.
      streaming: true,
      background: (entry) => UNASKED.has(cameBy(entry).name ?? ''),
      leased: options.leased,
      current: options.current,
      typed: options.typing &&
        ((session, text, inputs) =>
          options.typing?.(
            session,
            text,
            inputs?.flatMap((input) => {
              let turn = partOf(input)
              return turn ? [turn.turn] : []
            }),
          )),
      context: async (...args) => {
        reached('reading_files', null)
        return reached('files_read', await shown(...args))
      },
      inputSource,
      inputBody,
      // The conversation forks for its work.
      tools: [],
      // Each ask wears the space's persona on the platform's base, read from
      // the directory and held briefly (operator-persona.ts `heldBases`).
      wear: { bases: heldBases(env) },
      cachePrefix: {
        persona: BASE,
        key: 'yaks.app/operator',
        retention: 43_200,
        tools: ['tool_call', 'tool_load'],
      },
      // The notes following the words this step answers (`arrive`), once,
      // as far as they arrive within NOTES_WAIT of their start. Later ones
      // land in the transcript all the same, where the next step reads them:
      // the words' embedding held a first word back 1.8 s (T-7711).
      arriving,
      requestItems,
      meter,
      turnItems,
      prepareChild,
      resultText,
      readable,
      promptText,
      instructionScope,
      instructions,
      remote: async (session) =>
        toolsNamed(await roster(session), options.timed),
      reuseContext: {
        scope: (session, part) =>
          recallHop(
            PLATFORM_STORE,
            `operator context authority ${part} ${session}`,
            async () => {
              let work = await workFor(session)
              let [ctx, platform, space, answering] = await Promise.all([
                work.ctx,
                work.platform,
                work.space,
                part == 'tools' && options.browsers &&
                  (work.channel == 'chat' || work.channel == 'voice')
                  ? answeringFor(session)
                  : undefined,
              ])
              let screen = answering?.person == ctx.person &&
                  (answering?.channel == 'chat' ||
                    answering?.channel == 'voice')
                ? screenOf(answering.context?.screen)
                : undefined
              return JSON.stringify([
                work.eid,
                space.slug,
                space.operator,
                ctx.person,
                ctx.role,
                ctx.pa,
                platform,
                ctx.beyond.map((r) => [r.space.eid, r.role]).sort(),
                work.channel,
                work.held.confirm,
                work.held.record_app,
                work.held.content_app,
                work.held.proposal_review,
                work.held.withholds,
                // A list warmed before a page spoke cannot offer its tools,
                // and a list from another page cannot stand in for this one.
                ...screen ? [screen.id] : [],
              ])
            },
          ),
        retain,
        seen: (part, reused) =>
          reached(`${part}_${reused ? 'held' : 'cold'}`, null),
        // Kept in the store, so a cold isolate offers the last list at once
        // rather than waiting on the person's servers (bug 52444713): its
        // scope is still read each turn, and a call runs the fresh tool.
        ...store.marks
          ? {
            kept: {
              get: (session, part) =>
                store.marks!.get(`operator context ${part} ${session}`),
              set: (session, part, value) =>
                store.marks!.set(`operator context ${part} ${session}`, value),
            },
          }
          : {},
      },
      projection:
        `${PROJECTION}, current space oracle map, individual Reads and recall${
          options.latencyTrial ? ', app kind names' : ''
        }`,
      each: async (step, session) => {
        if (!session) return
        options.tell?.(session)
        let progress = forkProgress(step)
        if (progress) await answered(session, false, progress)
      },
      // A failure names the session's space beside it, which operator_read
      // takes as its space to read that session.
      report: (e, where) => {
        let tag = (space?: string) =>
          caught(e, {
            request: 'operator',
            ...where,
            ...space ? { space } : {},
          })
        if (!where.session) return tag()
        workingOf(store, where.session).then((w) => w?.space, () => undefined)
          .then(tag)
      },
      // Each refusal a tool gave the conversation, with its space
      // (refusals.ts): a connector tool's is its own call's, heard here once.
      refused: hearing(env, async (call) => {
        let session = String(comp(call, 'entry')?.session ?? '')
        let space = session ? (await workingOf(store, session))?.space : null
        return {
          session: session || null,
          space,
          slug: space ? (await dir().at(space))?.slug : undefined,
        }
      }),
    })
    let family = familyChoice(g, {
      catalog: async () =>
        await heldBases(env).read!(q`.model&?price&.limit=1000`),
      // Vertex AI lists its own releases and their prices.
      media: async (provider) =>
        provider == 'vertex-ai' ? await models[provider]?.list?.() ?? [] : [],
    })
    fx.handle(stepwise(
      handling(g, {
        starts: { ...starts, limit: STARTS },
        telling: {
          ...taskNews,
          answered: (decision) => tellAnswer(give, decision),
        },
        titles,
        runner: {
          ...runner,
          selectUsing,
          withholds: async (session) => (await workFor(session)).held.withholds,
          worksFor: (session) => worksFor(g, session),
          naming: NAMING,
          resolveModel: async (using, row, prior) => {
            let selected = await family(using, row, prior)
            if (!selected) {
              // The store's row is a copy: it takes the price of the
              // directory's, which the space is charged.
              let name = String((row.model as Comp).name)
              await repriced(
                g,
                row,
                (await catalogued(name))?.price,
                env.CLOCK?.now() ?? Date.now(),
              )
              // The machine has turned a tier into the row's model
              // (`machineAccount`), and no subscription is held here.
              return runner.resolveModel!({ ...using, grade: undefined }, row)
            }
            return {
              ...await runner.resolveModel!({
                ...using,
                provider: selected.provider,
              }, selected.row),
              selection: selected,
            }
          },
          observe: recording(env)
            ? (work) => {
              let turns = work.inputs.flatMap((input) => {
                let turn = partOf(input, undefined, work.session)
                return turn ? [turn] : []
              })
              if (work.phase == 'context') {
                modelStarting(turns, work.at + work.ms)
              }
              // A step shared by several turns reports its tool's stages to each:
              // the ones its run named, and the waits it made.
              let stages = work.phase == 'context' ? stagedSince(work.at) : [
                Number.isFinite(work.queued) &&
                `dispatch;dur=${Math.max(0, work.at - work.queued!)}`,
                work.effectAt != null && Number.isFinite(work.queued) &&
                `queue;dur=${Math.max(0, work.effectAt - work.queued!)}`,
                work.effectAt != null &&
                `prepare;dur=${Math.max(0, work.at - work.effectAt)}`,
                stagedFor(work.call),
                waitedSince(work.at),
              ].filter(Boolean)
                .join(', ') || undefined
              let nested = work.phase == 'context' ? [] : calledFor(work.call)
              let part = work.phase == 'context'
                ? {
                  phase: work.phase,
                  at: work.at,
                  ms: work.ms,
                  key: 'context|' + work.ask,
                  ...stages ? { stages } : {},
                }
                : {
                  phase: work.name == 'fork' ? 'fork start' : 'tool',
                  at: work.at,
                  ms: work.ms,
                  name: work.name,
                  key: `tool|${work.call}|${work.at}`,
                  ...stages ? { stages } : {},
                }
              recordTurns(
                env,
                turns.map((turn) => [turn, [...nested, part]]),
              )
            }
            : undefined,
          retry: (error, session, phase) => {
            let again = passing(error)
            if (again) caught(error, { request: `operator ${phase}`, session })
            return again
          },
          // Its answer goes back the way the words it answers came, however its
          // turn ended: a reply, a failure, or a stop.
          ended: async (session) => {
            await answered(session)
            options.tell?.(session)
          },
          // A reply said while newer words wait goes back now, the way the words
          // it answers came: the turn carrying on answers the newer ones.
          replied: (session) => answered(session, true),
        },
      }),
      options.timed,
    ))
    // A helper on its person's machine stopped here is stopped there, and words
    // it is given here are said there (@yaks/operator/operator-machine-helper).
    fx.handle({
      // A person's step acts as them, at the seat they hold when it runs.
      ...stepping(g.vocab, {
        authored: true,
        as: async (person) => {
          let at = await spaceOf(store)
          return at
            ? stepAs(store, person, await dir().role({ eid: at }, person))
            : null
        },
      }),
      text_post: operatorTexts(env, store, dir),
      operator_machine_stop: async (event) => {
        let { stopOnMachine } = await import(
          '@yaks/operator/operator-machine-helper'
        )
        await stopOnMachine(store, machines.at, event.entity.eid)
      },
      operator_machine_tell: async (event) => {
        let { tellOnMachine } = await import(
          '@yaks/operator/operator-machine-helper'
        )
        await tellOnMachine(store, machines.at, event.entity.eid)
      },
      // A row owed to a person's own machine goes over this space's tunnel,
      // which only the space's owner reaches.
      carry_send: async (event, tx, write, attempt) => {
        let { effects } = await import('@yaks/reach/effects')
        let { carry_send } = effects({ vocab: g.vocab }, {
          reading: async (person, row, query) => {
            let at = await spaceOf(store)
            if (!at || await dir().role({ eid: at }, person) != 'owner') return
            let [shown] = await g.read(
              and(...rowQuery(query).clauses, every()),
              {
                person,
                level: 'owner',
                eids: [row],
              },
            )
            return shown
          },
          reach: async (person) => {
            let at = await spaceOf(store)
            return at
              ? (await tunnel()).machine(env, at, person, {
                caller: 'operator',
                space: at,
              })
              : null
          },
        })
        await carry_send(event, tx, write, attempt)
      },
    })

    let captioning: NonNullable<Operator['hearing']> = (held, space) => {
      let session: Promise<string> | undefined
      return async (line, text) => {
        if (options.hearing) {
          session ??= rootAt(store, space.eid, held.person)
          options.hearing(await session, line, text)
        }
      }
    }

    // What to call a person in what the Operator shows of its work.
    let named = (person: string) => dir().nameAt(person)

    // An approved act, run as a call of the session that asked it, through
    // the person's tools as they stand now and asking nothing again; one
    // their role does not allow, as a call of the conversation of whoever
    // approved it, through theirs (./operator-approval-answer.ts,
    // operator-route.ts).
    let approve = approvals(
      store,
      offering.approved,
      (space, person) => dir().role({ eid: space }, person),
      async (person) => await named(person) ?? 'someone',
      needed,
    )

    return {
      ...listens,
      warm: async (person) => {
        let space = await spaceOf(store)
        if (!space) return
        let session = await rootAt(store, space, person)
        let held = await workingOf(store, session)
        if (held?.person != person || !held.conversation) return
        await base()
        await tallying(new Map(), async () => {
          let context = runner.warmContext(session)
          let map = telling.warmMap(session)
          let warming = Object.values(implementations).some((model) =>
              model.warm
            )
            ? current(space).then(({ model, provider }) =>
              implementations[provider]?.warm?.(model)
            )
            : undefined
          // Warm the Reads' title vectors on page open. In turn 6eea995a,
          // cold titles finished 0.5 s after the message embedding (T-6437).
          // The title cache and the space's embedding budget still apply.
          let titles = env.AI
            ? Promise.all([
              workFor(session).then((work) => work.space),
              readsOf(g, session, { bases: heldBases(env) }),
            ]).then(([space, names]) =>
              warmReads(names, textEmbedding(space, '').embed)
            ).catch((error) => {
              if (!(error instanceof Withheld)) {
                caught(error, { request: 'operator warm Reads', session })
              }
            })
            : undefined
          await Promise.all([context, warming, titles, map])
        })
      },
      store,
      confirmContact: async (held, id, number, agreed, code) => {
        let space = (await dir().at(held.space))!
        let ctx = await operatorContext(env, held, space, options.directory)
        return confirmTextContact(
          env,
          ctx,
          space,
          store,
          id,
          number,
          agreed,
          code,
        )
      },
      reads,
      reader,
      hearing: captioning,
      tools: offering.tools,
      design,
      children,
      machine: (held, space, session) =>
        reachMachine(space, held.person, () => topOf(g, session)),
      named,
      watching,
      appRows,
      scheduled,
      approve,
    }
  }

  return { memberList, operatorChoice, operatorRoster, platformBug, operating }
}

export type Operator = Listens & {
  store: Store
  /** An app's rows as a person reads them (./operator-part-text.ts). */
  appRows: AppRows
  /** Prepare the held context of a person's existing conversation. */
  warm: (person: string) => Promise<void>
  confirmContact: (
    held: Held,
    id: string,
    number: string,
    agreed: boolean,
    code?: string,
  ) => Promise<{ confirmed: string } | PhoneProof>
  /** What the model that answers `held`'s words in `space` is shown of a
   * file as it is (@yaks/model `Model.reads`, `Model.converts`). */
  reads: (
    model?: string,
    provider?: string,
    held?: Asker,
    space?: Space,
  ) => Promise<Shown>
  /** How it reads a chat room back, through the bot that heard it
   * (operator-room-reads.ts `Reader`). */
  reader: RoomReader
  /** Take interim text on the same conversation watch as model output. */
  hearing?: (
    held: Asker,
    space: Space,
  ) => (line: VoiceLine, text: string) => Promise<void>
  /** The tools the person's conversation is offered, for another model
   * working for them to call through the same reach: each `run` answers in
   * words, and refuses with a CallError as a tool does. */
  tools: (
    held: Asker,
    space: Space,
    /** the number the links its privileged acts wait on are texted to;
     * left out, as the conversation's newest words came
     * (./operator-approval-answer.ts) */
    confirm?: string,
  ) => Promise<{
    tools: { name: string; description: string; parameters: object }[]
    run: (name: string, args: Record<string, unknown>) => Promise<string>
  }>
  /** Whether externally launched helper work belongs in the hosted design route. */
  design: (
    session: string,
    source: string,
    text: string,
  ) => Promise<Comp | undefined>
  /** What a child of one of its sessions is started with (@yaks/session
   * `spawnChild`): on the hosted model, where its parent is answered by a
   * machine. */
  children: ChildLimits
  /** The machine `space`'s tunnel goes to, as `held`'s Operator reaches it
   * in the conversation `session` works for ({@link machineFor}), or null
   * where none serves them. */
  machine: (
    held: Asker,
    space: Space,
    session: string,
  ) => Promise<typeof fetch | null>
  /** What to call a person, as the page names them (directory `nameAt`). */
  named: (person: string) => Promise<string | null>
  /** A subscription's query, read as the person who set it. */
  watching: Watching
  /** One occurrence of a scheduled tool call and its optional checking helper. */
  scheduled: (row: Bundle, at: string) => Promise<void>
  /** Where the act a link approves stands for `who`, signed in, and with
   * `press` the tap that carries it out, or with `decline` the one that
   * spends it undone (./operator-approval-answer.ts `approvals`). */
  approve: (
    approval: string,
    digest: string,
    press?: Press,
  ) => Promise<Standing>
}
