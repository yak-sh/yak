import {
  outcomeTitle,
  summarizeUpdate,
} from '@yaks/platform/operator-update-title'
import { goTo } from '@yaks/platform/operator-go-tool'
import {
  calledFor,
  measuredModel,
  modelStarting,
  partOf,
  recording,
  recordTurn,
  stagedFor,
  stagedSince,
  turnAt,
  turnEnded,
  waitedSince,
} from './operator-timing.ts'
import { appRecap, replyNotice } from '@yaks/platform/operator-replies'
import { RECALL_SOURCE } from '@yaks/platform/operator-recall'
import { recallParts } from '@yaks/memory/earlier'
import { type Host, mailFrom, url as hostUrl } from '@yaks/platform/host'
import { shareCodeOf, shareLink } from '@yaks/platform/referral'
import { chatPath, YAK_SH } from '@yaks/platform/routes'
import { BROWSER_VOICE } from '@yaks/platform/operator-voice'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { planned, share } from '@yaks/platform/standing'
import { budget, visiting } from '@yaks/platform/meter'
import { operatorRefusal } from '@yaks/platform/refusal-loop'
import { startingContext } from '@yaks/platform/operator-start'
import { familyChoice } from '@yaks/platform/app-models'
import { line as q, whole as wholeLine } from '@yaks/query'
import { inputSource } from './operator-provenance.ts'
import { inputBody, SYSTEM_CHANNELS } from '@yaks/platform/operator-source'
import { chatFork } from './operator-chat.ts'
import { questionNotice } from './operator-helpers.ts'
import {
  type Bundle,
  type Comp,
  type Graph,
  identityEid,
  mint,
  type NamedTool,
  namedTool,
} from '@yaks/graph'
import { Refused, SHOW_MISSING } from '@yaks/graph/errors'
import { begin, lend, seed } from '@yaks/harness'
import type { Conversing } from '@yaks/harness/conversations'
import { skillItems, skillRead } from '@yaks/harness/skills'
import { readAt, readOpen, readsOf } from '@yaks/harness/worn'
import {
  type Answer,
  answerOf,
  type ChildLimits,
  contextManagement,
  contextTools,
  type Deps,
  forkAnswer,
  forkProgress,
  forkReceipt,
  grafted,
  inputOf,
  type Intake,
  kindOf,
  meterLine,
  recall,
  running,
  seqOf,
  sessionTools,
  stopFork,
  take,
  taskSession,
  textOf,
  type Told,
  type Tool,
  type ToolContext,
  topOf,
  transcript,
  usingOf as usingIn,
} from '@yaks/session'
import { passes } from '@yaks/session/turn'
import { derivedEid } from '@yaks/graph/identity'
import type { VoiceLine } from '@yaks/platform/operator-talk'
import type { Fragment } from '@yaks/speech'
import { short } from '@yaks/id'
import { bugEid, faultOf } from '@yaks/tracker/report'
import { CALLED, channelOf, HEARD, NOTED } from '@yaks/platform/operator-view'
import { cameBy } from '@yaks/platform/operator-draw'
import { fetchable } from './newcomer.ts'
import { listing } from '@yaks/mcp'
import {
  type Listed,
  listPrice,
  type Model,
  ModelError,
  modelReads,
  modelResults,
  onward,
  type Price,
  type Request as Step,
  windows,
  withheld as withheldFrom,
  type Withholds,
} from '@yaks/model'
import { forwarding } from '@yaks/model/step'
import { overloaded } from '@yaks/durable-object/resets'
import {
  falling,
  MACHINE,
  MACHINE_ONLY,
  machineTurns,
  namesFor,
  onMachine,
  turnOf,
} from '@yaks/platform/operator-machine'
import {
  BudgetError,
  resumeWaiting,
  waitForFunds,
} from '@yaks/platform/operator-wait'
import { activitySource } from '@yaks/platform/operator-activity'
import { EVENT } from '@yaks/platform/operator-event'
import type { Calling } from '@yaks/tunnel/hosted'
import { platform, ready, served } from './providers.ts'
import { advertised } from './provider-names.ts'
import { artifactsOf } from '@yaks/blob/attachment'
import {
  attached,
  fileContext,
  PROJECTION,
  showing,
} from './operator-inputs.ts'
import { agents, operatorProviders, operatorSocketProviders } from './config.ts'
import { inputSchemaOf } from '@yaks/tools/schema'
import {
  CallError,
  invoke,
  runner as toolRunner,
  unreferenced,
  type Watch,
  watched,
} from '@yaks/tools'
import { ranked, seatsAs } from './people.ts'
import { friendsOf } from './friend-reads.ts'
import { withSelection } from '@yaks/platform/operator-selection'
import { asked as showArgs } from '@yaks/graph/tools'
import type { Options as Trials } from '@yaks/trial/tools'
import { ORACLE } from '@yaks/topic'
import { GENERIC, own as ownOf } from '@yaks/platform/operator-own'
import { workNames } from './operator-tasks.ts'
import { conversationTask } from '@yaks/platform/task-rows'
import { taskText } from '@yaks/task/text'
import { worded } from '@yaks/tools'
import { keepResult, resultValue } from './results.ts'
import { outputView } from '@yaks/context'
import type { Handlers } from '@yaks/effects'
import { type Directory, directoryOf } from './directory.ts'
import { expiring } from '@yaks/fp'
import { sharing } from './lib/shared.ts'
import type { Role, Space } from '@yaks/platform/directory-types'
import { readingReach } from './operator-reach.ts'
import {
  localReach,
  openOperatorContext,
  operatorContext,
  type OperatorCtx,
  operatorDirectory,
} from './operator-context.ts'
import { conversant, type Reader, seenBy } from '@yaks/platform/operator-access'
import { NAMING } from './operator-conversations.ts'
import { writes } from '@yaks/member'
import { inReach } from './declared.ts'
import type { Reach } from './reach.ts'
import { described, type Listed as Readable, listed } from './standing.ts'
import { connected, reaching } from './agent.ts'
import { coded } from './agent-code.ts'
import { connectedCatalogue, connectedTools } from './connected-mcp.ts'
import { connectedClients } from '@yaks/connections/mcp'
import { decisionRelay, relayTools, waitingOn } from './operator-relay.ts'
import { listsOf } from './operator-lists.ts'
import { ledger } from './ledger.ts'
import { admin, type Args, type Ctx, inSpace } from './tool.ts'
import { refuse } from '@yaks/tools/arguments'
import { transferEmail } from './app-transfer.ts'
import { adminTools } from './operator-admin.ts'
import { platformFault } from './unseen.ts'
import type { Env } from './env.ts'
import { meta } from './speaks.ts'
import type { Held } from './build-door.ts'
import { HEED_OPERATOR } from '@yaks/platform/door'
import { accounted, resultOf, type Whose } from './meter.ts'
import {
  background as retain,
  caught,
  defect,
  filed,
  refused,
} from '@yaks/workerd/defects'
import { hearing } from './refusals.ts'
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
import type { OperatorStore } from '@yaks/platform/operator-store'
import { embedder, FLOORS, withheld } from './embedding.ts'
import { type Embedder, sharingText, Withheld } from '@yaks/embedding'
import { embeddings } from './metered.ts'
import {
  readNoteParts,
  readsNote,
  signupRead,
  warmReads,
} from './operator-reads.ts'
import {
  ANSWERING,
  beginning,
  confirmOf,
  fromWhom,
  HEARSAY,
  keepFile,
  madeFiles,
  mailSend,
  PAGE,
  proofOf,
  RELAYED,
  replyRows,
  type Request as Requested,
  type Shown,
  SMS,
  speaker,
  speakersOf,
  TAKING,
  UNASKED,
  UNPROVEN,
  UNTOLD,
} from './operator-channels.ts'
import { type Image, imagesIn } from '@yaks/tools/value'
import { unbase64 } from './bytes.ts'
import { HANDOFF, handoffNote } from '@yaks/platform/operator-handoff'
import { handoffsTool } from './operator-handoff.ts'
import { sessionSend } from './operator-send.ts'
import { spacesTool } from './operator-staff.ts'
import {
  attachedOf,
  type File,
  filesForCall,
  type FileSource,
  keptOf,
} from '@yaks/platform/operator-files'
import {
  escalate,
  escalationAnswer,
  investigatorOf,
  oddReport,
  reportSafety,
} from './operator-escalate.ts'
import { rootAt, spaceOf } from '@yaks/platform/operator-root'
import { CONTENT_CHAT } from '@yaks/platform/operator-panel'
import { reviewerTools, reviewInstructions } from './operator-proposal.ts'
import { textStatus } from '@yaks/platform/operator-sent'
import { operatorTexts, textPerson, textSend } from './operator-texts.ts'
import { kept as kernelDir, whereaboutsShow } from './whereabouts.ts'
import { updatesList } from './operator-glance.ts'
import { placeSet } from '@yaks/platform/located'
import { clockItem } from '@yaks/platform/local-time'
import { nameSet } from '@yaks/platform/named'
import {
  acquainted,
  approvals,
  asker,
  confirming,
  ESCALATING,
  type Press,
  type Standing,
  steering,
} from './operator-approvals.ts'
import { heardIn, unvouched } from './operator-heard.ts'
import { readIn } from './attachment-core.ts'
import { confirmTextContact, contactAdd } from './operator-contacts.ts'
import { SIGNUP, signupTools } from './operator-signup.ts'
import { notificationSend, updatesDismiss } from './operator-alerts.ts'
import {
  chatRead,
  chatRoomSet,
  chatSend,
  peopleIn,
  privateIn,
  type Reader as RoomReader,
  readerOf,
  roomsOf,
  spaceRooms,
} from './operator-rooms.ts'
import { PLATFORMS } from './chat.ts'
import { phoneNumbers, phoneSend } from './operator-line.ts'
import { imageNew } from './operator-images.ts'
import { voiceTools } from './operator-voices.ts'
import { googleAccounts, googleTold, googleTools } from './operator-google.ts'
import { apiCall, integrationsTold } from './operator-integrations.ts'
import { notification } from '@yaks/platform/operator-updates'
import {
  type Lending,
  pickTools,
  publicity,
  roundAsking,
  tappingAt,
  trialRunning,
} from './operator-trials.ts'
import {
  finished as workFinished,
  fired,
  helperInput,
  subscriptionTools,
  UNSUBSCRIBABLE,
  wakeTools,
  type Watching,
} from './operator-schedules.ts'
import { type BrowsersLent, browserTools, PICTURE } from './operator-browser.ts'
import {
  based,
  bases,
  heldBases,
  personaFor,
  spaced,
} from './operator-persona.ts'
import type { Reads } from '@yaks/persona'
import {
  BASE,
  type Choice,
  chooser,
  DESIGN_MODEL,
  DESIGN_PROVIDER,
  designModelOf,
  designModelSet,
  designWork,
  helperFamily,
  listingOf,
  longForFork,
  namedBy,
  usingFamily,
  usingForDesign,
  workWords,
} from '@yaks/platform/operator-model'
import {
  oracleContext,
  oracleMap,
  oracleTopic,
  TOPIC,
  topicOf,
} from './operator-oracles.ts'
import { attachmentKey } from '@yaks/platform/attachment-key'
import { appConnections } from './connection-tools.ts'

export { operatorContext } from './operator-context.ts'

type Store = OperatorStore
export type Options = {
  directory?: () => Directory
  model?: Model
  providers?: Record<string, Model>
  classifier?: Model
  updateTitleModel?: Model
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
  // How it reads a chat room back through the bot that heard it, where not
  // through the platform's API (operator-rooms.ts `readerOf`).
  reader?: RoomReader
}
// Bookkeeping belongs to the invocation's agent and session as much as its
// calls do. Direct provenance also keeps visibility independent of nesting.
let recorded = (g: Graph, session: string, space: string): Graph => {
  let owned = (bundles: Bundle[]) =>
    bundles.map((b) =>
      b.tool ? b : { ...b, $actor: b.$actor ?? { by: space, via: session } }
    )
  return {
    ...g,
    apply: (bundles, opts) => g.apply(owned(bundles), opts),
    admit: (bundles, opts) => g.admit(owned(bundles), opts),
  }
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
// it works for to choose (@yaks/platform/operator-updates).
let ASKING =
  ' Ask the person you work for: the question reaches them in their Updates under Needs you, with a button for each choice, and what they choose comes back to you in your conversation with them. It is shown alone there, read later and apart from this conversation, so its question says in plain words, to them, what it is about and what choosing does. It is also told to them the way they chose to be alerted, so it reaches them away from this conversation; send no notification_send about it. Use it for a choice that is theirs to make (spending money, sending to people, deleting, or between options of an app), not to confirm routine work or to ask which way to build something. A choice can show what it means beside it, by an id in its shows: an image’s attachment id (from image_new, or a file sent in the conversation), a doc’s id for prose, or a draft’s id (from app_files) to show that draft of an app as it stands, each on its own preview, so options can be chosen between; an app’s eid shows their own draft of it.'

// What the Operator is told of the spaces it reaches beyond its own.
let told = (
  ctx: OperatorCtx,
  space: Space,
) =>
  ctx.beyond.length
    ? `${
      ctx.pa
        ? `${space.slug} is this person's own space, so you are their personal assistant and also reach their other spaces`
        : `You also reach the spaces that let ${space.slug}'s Operator in`
    }, with the role you have in each: ${
      ctx.beyond.map((r) => `${r.space.slug} (${r.role})`).join(', ')
    }. Name the space, or the app as space/app, to work in one of them.`
    : ''

// The line that tells the Operator how people reach it (@yaks/platform/
// operator-reach), empty when its numbers cannot be read.
let reachOf = async (env: Env, space: Space) => {
  let [{ reachTold }, { spaceNumbers }] = await Promise.all([
    import('@yaks/platform/operator-reach'),
    import('./phones.ts'),
  ])
  let numbers = await spaceNumbers(env, space).catch((e) => {
    caught(e, { request: 'operator reach numbers', space: space.slug })
    return {}
  })
  return reachTold({ email: mailFrom(space.slug, null, env), ...numbers })
}

// The conversation and model serving this turn are known only after routing.
// They follow the transcript with the other turn context.
let serving = (conversation: string, model?: Bundle, provider?: Bundle) => {
  let name = comp(model, 'model')?.name
  let by = comp(provider, 'provider')?.name
  return `This conversation is your session ${
    short(conversation)
  }; read it with self true to see its entries and its using{provider, model}.${
    name
      ? ` This turn is answered by the model ${name}${
        by ? ` from ${by}` : ''
      }: name it when asked which model you are.`
      : ''
  } You are the person's Operator on yaks.app, never ChatGPT, Claude or another company's assistant.`
}

// The rows of the model and provider a session's turns are answered by.
let servedIn = async (g: Graph, session: string) => {
  let using = await usingIn(g, session)
  let eids = [using?.model, using?.provider].filter(Boolean).map(String)
  let rows = eids.length ? await g.get(eids) : []
  let of = (eid: unknown) => rows.find((r) => r?.entity.eid == eid)
  return { model: of(using?.model), provider: of(using?.provider) }
}

// What the Operator is told when the person it is talking with has no seat
// in its space to write with: it has only their permissions. Someone with no
// seat at all is answered by the space's helper for visitors, which reads the
// apps of the space anyone may read (declared.ts `visiting`), named here so
// that it looks there first.
let outside = (
  space: Space,
  role: Role | null = null,
  apps: Readable[] = [],
  env: Host = {},
) =>
  role
    ? `Your role in ${space.slug} is ${role}: read only the apps and rows this person can read through your tools. You cannot change them or read the space's private Operator memories, tasks or other people's conversations. You may also help this person sign up through the sign-up tools when they are offered; ask the question returned by next and record only answers they gave.`
    : `The person you are talking with is not a member of ${space.slug}. You are the space's helper for them, not the Operator that works for its people: you act with only their permissions, so its private apps, conversations and memories are closed to you. Your goal is to answer what they ask, looking it up for them.${
      apps.length
        ? ` What ${space.slug} publishes is its own word, so start there: anyone may read these apps of it, and so may you, with your read tools (graph_query, graph_show, search) and on their pages.\n${
          apps.map((e) => `- ${described(e, env)}`).join('\n')
        }\n`
        : ' '
    }The web and what they tell you fill in the rest. What none of that answers, or what needs one of the space's people (their answer, their choice, their data or their permissions), raise with escalate: who asked and what they want, in a line or two of your own words, and tell them you passed it on.`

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
// (@yaks/platform/operator-own), mail_send is its own letter for the person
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
// holds under the same names (@yaks/platform/operator-own).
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

// Why a turn whose words came from outside the space (operator-channels.ts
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

// Why a member's turn on RCS (operator-channels.ts `UNPROVEN`) holds only
// some of the Operator's tools.
let TEXTED =
  'this turn answers an RCS message, whose sender number can be faked, so it ' +
  'holds reads, telling the person, and its answer, which goes by text to ' +
  'their number. Anything that changes the space or sends elsewhere waits ' +
  'for them to ask in their chat, where a link in your answer signs them in, ' +
  'or by email; tell them so.'

// Whether words on `channel` are proven the person's own, so their turn
// reaches the servers they connected: not a reply from someone outside the
// space (`ANSWERING`) nor a text, whose number anyone can show (`UNPROVEN`).
let proven = (channel: string) =>
  !ANSWERING.has(channel) && !UNPROVEN.has(channel)

// The person's own words on authenticated channels can name their account.
let naming = (channel = '') =>
  ['chat', 'email', 'update', 'connector'].includes(channel) ||
  PLATFORMS.has(channel)

let SIGNUP_READ = 'operator:signup'
let YAK_SH_READ = 'operator:yak-sh'
let signupNote = (entries: readonly Bundle[], input: number) => {
  let row = entries[input - 1]
  let source = comp(row, 'prompt')?.source
  return source == SIGNUP_READ || source == YAK_SH_READ ? row : undefined
}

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
// what it wrote (@yaks/platform/app-command `commandReply`), the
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
  'domain_detach',
  'member_add',
  'member_remove',
  'grant',
  'screen_pair',
  'guide',
  'about',
  'operator_remove',
  'operator_settle',
  'operator_stop',
  'operator_retry',
  'library_add',
  'library_remove',
  'connection_attach',
  'store_attach',
  'store_merge',
  'connection_lend',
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
  'wake_set',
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

// What a caller other than a turn's own runner offers: the tools it holds.
let offerable = (tools: Tool[]) => tools.filter((t) => !t.withheld)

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
    query: watchedOr(t.watch!, t.name, args).query,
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

/** Who is in the space and as what, as `person` reads it (people.ts
 * `seatsAs`): a subscription to it watches the seats live. */
export let memberList = (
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
        unbase64(image.data),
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

// Discovery is refreshed before every ask: a deploy may add words and tools.
export let operatorRoster = async (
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
  }: {
    space: string
    tasked?: boolean
    member?: boolean
    session?: string
    remote?: boolean
    /** who would answer a trial's calls, which prices a round */
    trials?: Trials
    /** the tools code_mode's scripts may not call (agent-code.ts) */
    unscripted?: Set<string>
    record?: { app: string; space: string }
    // The person's servers, when the step already asked for them.
    connecting?: ReturnType<typeof connectedTools>
    /** Current app reach already being read for this step. */
    appReach?: ReturnType<typeof inReach>
  },
): Promise<Tool[]> => {
  ctx.dir = ctx.reopen!()
  ctx.surface = 'operator'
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
  let kept = ownOf(work, { person: ctx.person, member }, {
    with: { '@yaks/trial': trials ?? {} },
  })
  let self = kept.graph
  let packaged = kept.tools.filter((t) => kept.from(t.name) != GENERIC)
  let ownNamed = new Set([...elsewhere, ...packaged.map((t) => t.name)])
  let memories = member
    ? packaged.filter((t) => kept.from(t.name) == '@yaks/memory')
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
    (from == 'own' ? await heardIn(self, out) : await unvouched(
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
      },
      (answer, state, keeps) =>
        !t.readOnly && !t.applied && state == 'done' && keeps !== false
          ? target.apply(answer)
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
    // Applied tools already wrote through their own store; generic writes
    // return patches and use the same graph application as the connector.
    return {
      text,
      with: {
        ...refusal
          ? { refusal: comp(refusal, 'refusal')! }
          : { output: { source: call.entity.eid, value: resultValue(out, t) } },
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
            run: async (call, graph) => {
              let answer = await t.recover!(call, graph)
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
      ...member ? { own: { tools: memories, graph: self, calls } } : {},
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
          memories.some((m) => m.name == t.name) ? 'own' : 'apps',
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
        ctx.contentApp && (t.name == 'graph_apply' || t.name == 'app_propose'))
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
    })),
    // Their own words, sent on to their machine as theirs: only someone who
    // writes in the space, as the rest of what changes anything is. What
    // they answer is a receipt of the relay, in the platform's words.
    ...member
      ? [
        ...relayTools(ctx, work, remote, (s) => topOf(work.g, s), asking),
        decisionRelay(ctx, work, (s) => topOf(work.g, s)),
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
          (await import('./connections.ts')).connectionsRow(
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
        if (tasked && t.name == 'task_update') {
          return { ...tool, description: t.description + ON_TASK }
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
          parameters: { ...parameters, properties: rest },
          run: async (args, context) => {
            // A file a choice shows is kept in the space's bucket: its
            // artifact row says what it is, as a file sent in the
            // conversation has one.
            let files = await shownFiles(
              ctx.env,
              await ctx.dir.at(space),
              args.choices,
            )
            if (files.length) await work.g.apply(files, { trusted: true })
            let answer = await tool.run(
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

// What the Operator does when yaks.app, not the app, is at fault: it tells
// the platform's tracker (M-37965), where its people fix it, and changes
// nothing in the app to get around it. A report about a break the tracker
// already has files under that break's fault, at the time and release where
// it happened. One that adds to an earlier report's thread files under the
// fault that thread keeps. The Operator's report adds its words to the bug's
// history, tagged `waiting`, since its person waits on it: heal starts its
// fixer as realtime work (@yaks/heal `waited`). It also opens a support
// thread, as feedback does (feedback.ts), or adds to the one it names, so the
// people who run yaks.app hear it at once and their answer comes back to this
// conversation (support-reply.ts).
export let platformBug = (ctx: Ctx, space: Space): Tool => ({
  name: 'platform_bug',
  title: 'Report a yaks.app fault',
  step: {
    doing: 'Telling the yaks.app team about a fault…',
    done: 'Told the yaks.app team about a fault',
    icon: 'send',
  },
  description:
    "Report that yaks.app itself is at fault, not the app's own files: a tool that answered wrongly, a refusal the guide says should pass, a deploy that lost what was sent. Say what you did, what yaks.app answered, and why the app is not the cause. When it is about an app's error, give that error's id, as app_errors lists it, and the report joins what yaks.app already knows of it. It reaches the people who run yaks.app in a support thread, whose answer comes back here; leave the app as it is. Report it yourself as soon as you meet it, without being asked. The report is yours to handle: tell the person only what the fault changes for them.",
  parameters: {
    type: 'object',
    properties: {
      text: { type: 'string', description: 'What is wrong in yaks.app.' },
      app: { type: 'string', description: 'The app it happened in.' },
      error: {
        type: 'string',
        description:
          'The id of the app error this is about, as app_errors lists it (#13dea90f50).',
      },
      thread: {
        type: 'string',
        description: "An earlier report's support thread, to add this to.",
      },
    },
    required: ['text'],
  },
  run: async (args) => {
    let text = String(args.text ?? '').trim()
    if (!text) throw refuse('arguments', 'say what is wrong in yaks.app')
    let word = typeof args.error == 'string' ? args.error.trim() : ''
    let about = word
      ? await platformFault(
        ctx.env,
        space,
        (await inSpace(ctx, { space: space.slug })).who,
        word,
      )
      : undefined
    if (word && !about) {
      throw refuse(
        'missing',
        `no error ${word} in ${space.slug}; give an id app_errors lists, or none`,
      )
    }
    let feedback = await import('./feedback.ts')
    let thread = typeof args.thread == 'string' ? args.thread.trim() : ''
    let earlier = thread && !about
      ? await feedback.threadFault(ctx, thread).catch((error) => {
        // The report still files, as a bug of its own.
        caught(error, { request: 'operator support thread' })
        return undefined
      })
      : undefined
    let occurrence = filed(
      text,
      {
        request: 'operator found a platform fault',
        waiting: 'operator',
        space: space.slug,
        ...typeof args.app == 'string' ? { app: args.app } : {},
        ...about ? { scope: space.eid, occurrence: about.occurrence } : {},
      },
      about
        ? { fault: about.fault, at: about.at, commit: about.commit }
        : { fault: earlier },
    )
    let told = await feedback.faultFeedback(
      ctx,
      {
        // The app goes in the words: a name the directory cannot place
        // would refuse the thread, and the report must reach a person.
        text: `${text}\n\nReported by the Operator with platform_bug${
          typeof args.app == 'string' ? ` in app ${args.app}` : ''
        }${
          // The box's letter task and heal's fixer meet on the bug this names
          // (@yaks/mail `subjects`).
          occurrence
            ? `; tracker occurrence ${occurrence.entity.eid}.\n\nAbout: ${
              bugEid('', faultOf(occurrence))
            }`
            : '.'}`,
        ...thread ? { thread } : { space: space.slug },
      },
      occurrence && faultOf(occurrence),
    ).catch((error) => {
      // The tracker has it either way; a thread it could not open is ours.
      if (!refused(error)) caught(error, { request: 'operator support thread' })
      return undefined
    })
    let id = (told?.value as { thread?: string } | undefined)?.thread
    return id
      ? `Reported to the people who run yaks.app, in support thread ${id}. Their answer comes back to this conversation.`
      : 'Reported to the people who run yaks.app.'
  },
})

/** What the Operator runs on where the directory names nothing
 * (@yaks/platform/operator-model): the first of config.ts `agents` whose
 * provider the Worker holds every credential of, by default GPT-6.2 Sol on
 * the Operator's OpenAI key; without that key Opus on the platform's
 * Anthropic key; and without either GLM on Workers AI. */
export let operatorChoice = (env: Env, machine = false) => {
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

/**
 * The hosted models a step asked of `asked` goes on to where its provider
 * refuses it, the model retired or unknown or its own account dry
 * (@yaks/model `onward`), in order:
 * `asked`, the models its space may be answered with (`own`), then each of
 * `choices` (config.ts `agents.operator`) whose provider `serves`.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { chainOf } from './operator.ts'
 * let choices = [
 *   { provider: 'a', model: 'a1' },
 *   { provider: 'b', model: 'b1' },
 *   { provider: 'c', model: 'c1' },
 * ]
 * let serves = (p: string) => p != 'c'
 * let names = (asked: { provider: string; model: string }) =>
 *   chainOf(asked, [{ provider: 'b', model: 'b2' }], choices, serves)
 *     .map((c) => c.provider + ':' + c.model)
 * equal(names({ provider: 'x', model: 'old' }), ['x:old', 'b:b2', 'a:a1', 'b:b1'])
 * equal(names({ provider: 'a', model: 'a1' }), ['a:a1', 'b:b2', 'b:b1'])
 * equal(names({ provider: 'b', model: 'b2' }), ['b:b2', 'a:a1', 'b:b1'])
 * ```
 */
export let chainOf = (
  asked: Choice,
  own: Choice[],
  choices: Choice[],
  serves: (provider: string) => boolean,
): Choice[] => {
  let all = [asked, ...own, ...choices.filter((c) => serves(c.provider))]
  let key = (c: Choice) => c.provider + '\n' + c.model
  return all.filter((c, i) => all.findIndex((d) => key(d) == key(c)) == i)
}

/**
 * The machine that answers an Operator's model steps for `person` in `space`,
 * as the `fetch` that reaches it through the space's tunnel, or null: the
 * space has a tunnel, the person is its owner (tunnel.ts `machine`), and they
 * are a platform admin. The machine is told its owner's Operator asks, and in
 * which conversation (`via`). The provider and the step's route are anyone's
 * (@yaks/model/step); this is the one place that says only an admin's
 * Operator is served by a machine (D-153799). Everyone else's turn in the
 * same space, a member's or a stranger's, is answered by a hosted model: an
 * Operator has the permissions of the person it is talking with, and a
 * subscription is its owner's alone. Even for them the machine answers only
 * words that name it, or every turn where their space's persona chose it
 * (`using{provider: machine}`); otherwise their Operator runs on the hosted
 * model as everyone's does.
 */
export let machineFor = async (
  env: Env,
  space: Pick<Space, 'eid' | 'tunnel' | 'tunnelTrashed'>,
  person: string,
  open: () => Directory = operatorDirectory(env),
  via?: Calling['via'],
): Promise<typeof fetch | null> => {
  if (!space.tunnel || space.tunnelTrashed || !person) return null
  // Whether they are the admin and whether the tunnel is theirs are asked at
  // once: neither needs the other's answer.
  let [chief, fetch] = await Promise.all([
    admin({ dir: open(), person }),
    import('./tunnel.ts').then((t) =>
      t.machine(env, space.eid, person, {
        caller: 'operator',
        space: space.eid,
        via,
      })
    ),
  ])
  return chief ? fetch : null
}

// What an Operator session works with, kept on it (`operator_session`) so
// every step, in whichever wake of the object, reads it again: the space, and
// the person whose reach it has.
type Working = {
  space: string
  person: string
  administrative?: boolean
  signup?: string
  channel?: string
  record_app?: string
  content_app?: string
  proposal_review?: string
  withholds?: Withholds
  conversation?: boolean
  // The number the links its privileged acts wait on are texted to
  // (operator-channels.ts `confirmOf`).
  confirm?: string
  files?: File[]
  // For an investigation, the visitor who reported what it looks into.
  visitor?: string
}
let workingOf = async ({ g }: Store, session: string) => {
  let [row] = await g.get([session], ['operator_session'])
  return comp(row, 'operator_session') as Working | undefined
}
// Pre-change sessions keep the source on their request rather than the session.
let channelAt = async (store: Store, session: string, work?: Working) =>
  work?.channel ??
    String((await requestAt(store, session))?.request?.channel ?? '')
// The number the links a session's privileged acts wait on are texted to
// (operator-channels.ts `confirmOf`): as its words were carried, or for a
// session carried before that was kept, from its conversation's newest words.
let confirmAt = async (store: Store, session: string, work?: Working) => {
  if (work?.confirm) return work.confirm
  let channel = await channelAt(store, session, work)
  if (!SMS.has(channel) && channel != 'voice') return undefined
  let request = (await requestAt(store, session))?.request
  return confirmOf({ ...request, channel })
}
// The newest request of a session's conversation, and when it came.
let requestAt = async (store: Store, session: string) => {
  let top = await topOf(store.g, session)
  let [row] = await store.g.read(
    q`.operator_request.session=${top} .order=-created.at .limit=1 .fields=operator_request,created.at`,
  )
  return row && {
    request: comp(row, 'operator_request') as Requested | undefined,
    at: String(comp(row, 'created')?.at ?? ''),
  }
}
/** Whom a step of a conversation acts for: its person, or, in a room the
 * space hears in full (chat.ts `arrived`), whose conversation is a guest's
 * standing for the room, the member who wrote its newest words, with that
 * member's tools (T-2089). A chat platform's words are kept as their writer's
 * only when their account there is linked to them; anyone else's are a
 * guest's, who holds no seat, so the room's guest acts for them. */
export let actorOf = async (
  store: Store,
  session: string,
  o: Working,
  dir: Pick<Directory, 'role'>,
): Promise<Working> => {
  let [newest] = await store.g.read(
    q`.entry.session=${await topOf(
      store.g,
      session,
    )} .intake !notice .order=-entry.seq .limit=1 .fields=channel.name,created.by`,
  )
  let member = await seatedWriter(newest, o, dir)
  return member ? { ...o, person: member, administrative: undefined } : o
}
// The member whose words an input is, said in a chat or voice room by
// someone other than the conversation's person, or nothing. A voice room's
// words are said on the `voice` channel by whoever spoke last
// (operator-calls.ts `Ticket.room`): a phone call's writer is its person.
let seatedWriter = async (
  input: Bundle | undefined,
  o: Working,
  dir: Pick<Directory, 'role'>,
) => {
  let writer = comp(input, 'created')?.by as string | undefined
  let channel = String(comp(input, 'channel')?.name)
  if (
    !writer || writer == o.person ||
    !(PLATFORMS.has(channel) || channel == 'voice')
  ) return undefined
  return await dir.role({ eid: o.space }, writer) ? writer : undefined
}
// The role a turn's asks ran with, from their instruction scope
// (`instructionScope`): null for a turn acting for its conversation's own
// person or for no member, undefined where no ask recorded one (asks before
// the scope named the role).
let ranAs = (asks: Bundle[], o: Working) => {
  for (let ask of asks) {
    let scope = JSON.parse(String(comp(ask, 'sending')?.scope ?? 'null'))
    if (!Array.isArray(scope) || scope.length != 2) continue
    let [person, role] = scope
    return person == o.person ? null : role ?? null
  }
}
/** The lines of a conversation a turn acting for someone with no seat in
 * the space reads (@yaks/session/react `Deps.readable`): the words said, the
 * Operator's answers, and what turns acting for no member brought in. A turn
 * a member's words began ({@link actorOf}) ran with their tools, so its
 * calls, results and other inputs are theirs, as is a summary of them,
 * whatever became of that member's seat since: a turn is decided by the role
 * its asks recorded, and by its writer's role now only where they recorded
 * none. Every line, where no member's turn ran. */
export let unseated = async (
  store: Store,
  session: string,
  o: Working,
  dir: Pick<Directory, 'role'>,
): Promise<((line: Bundle) => boolean) | undefined> => {
  let [inputs, asks] = await Promise.all([
    store.g.read(
      q`.entry.session=${session} .intake !notice .order=entry.seq .fields=entity.eid,entry.seq,channel.name,created.by`,
    ),
    store.g.read(
      q`.entry.session=${session} .ask .order=entry.seq .fields=entry.seq,sending.scope`,
    ),
  ])
  // Each writer's role is asked once, however often they spoke.
  let roles = new Map<string, ReturnType<Directory['role']>>()
  let once: Pick<Directory, 'role'> = {
    role: (space, person) => {
      let role = roles.get(person) ?? dir.role(space, person)
      roles.set(person, role)
      return role
    },
  }
  let turns = await Promise.all(inputs.map(async (input, i) => {
    let seq = seqOf(input)
    let next = inputs[i + 1] ? seqOf(inputs[i + 1]) : Infinity
    let role = ranAs(
      asks.filter((ask) => seqOf(ask) > seq && seqOf(ask) < next),
      o,
    )
    return {
      seq,
      member: role === undefined
        ? !!await seatedWriter(input, o, once)
        : !!role,
    }
  }))
  if (!turns.some((t) => t.member)) return undefined
  let said = new Set(inputs.map((input) => input.entity.eid))
  let theirs = (line: Bundle) =>
    !!turns.findLast((t) => t.seq < seqOf(line))?.member
  return (line) =>
    line.checkpoint
      ? !turns.some((t) => t.member && t.seq < seqOf(line))
      : said.has(line.entity.eid) || kindOf(line) == 'output' || !theirs(line)
}
// Whether a conversation has begun: its row is a session. Presence is
// counted, so its computed status is never read.
let conversed = async ({ g }: Store, session: string) =>
  Number((await g.rows(q`.entity.eid=${session}&.session&.count`))[0]?.n ?? 0) >
    0
// The session an ask is charged for, and its space: its own, or for an
// exchange a session has on its own behalf (a compaction's summary, whose
// session is sourced by a call from an entry of the one it compacts), that
// session.
let payerOf = async ({ g }: Store, ask?: string) => {
  let asking: string | undefined
  for (let eid = ask, hops = 0; eid && hops < 4; hops++) {
    let [row] = await g.get([eid], ['entry'])
    let session = comp(row, 'entry')?.session
    if (typeof session != 'string') break
    asking ??= session
    let [held] = await g.read(
      q`.entity.eid=${session}&.fields=operator_session.space,session.source`,
    )
    let o = comp(held, 'operator_session') as Working | undefined
    if (o) return { asking, paying: { space: o.space, session } }
    let source = comp(held, 'session')?.source
    let [call] = source ? await g.get([String(source)], ['call']) : []
    eid = comp(call, 'call')?.source as string | undefined
  }
  return { asking }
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
  let o = await actorOf(store, session, held, dir)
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
  let remote = !o.signup && !o.content_app && channel != HANDOFF &&
    proven(channel)
  let contentApp = o.content_app
  let here = { ...openedFor.here, remote, contentApp }
  let ctx = openedFor.ctx.then((ctx) => ({ ...ctx, remote, contentApp }))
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
    files: o.files ?? [],
    held,
  }
}

// Each step of an Operator session is counted and remembered as a request
// is (lib/hops.ts `counted`), and traced: its tool roster, instructions and
// payer share the answers.
let steps = new WeakSet<Tally>()
let stepwise = (handlers: Handlers): Handlers =>
  counted(handlers, (tally) => {
    steps.add(tally)
    traced(tally)
  })

// How long a step took to ask its model and hear its answer, and the round
// trips it made on the way, in the Worker's logs: store hops, bucket reads,
// and trips to the cached Files door (files.ts `door`). Its stage marks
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

// The task a session (or the session its helper works for) carries on, or ''
// for a person's conversation.
let taskOf = async (store: Store, session: string) => {
  let [link] = await store.g.read(
    q`.contains .edge.to=${await topOf(store.g, session)}`,
  )
  return String(comp(link, 'edge')?.from ?? '')
}

// What a person is told of a conversation a fixed yaks.app bug had stopped
// and that was run again; what came of it is in its chat, and whatever it
// means them to read it tells them itself (notification_send).
let RERAN = {
  subject: 'I started your work again',
  words:
    "Something you asked me for stopped because of a problem in yaks.app. That problem is fixed now, so I started again from where it stopped. You don't need to do anything, and you can reply with any question.",
}

// The way a request is answered: its channel, and whom it reaches by it, the
// same for every request said in one group text, whoever in it wrote it.
let routeOf = (request?: Comp) => {
  let group = request?.group as string[] | undefined
  return JSON.stringify([
    request?.channel ?? '',
    group ? [request?.address, ...group].sort().join() : request?.address ?? '',
    request?.reply_to ?? '',
    request?.via ?? '',
  ])
}

// Who the Operator's replies name: yaks.app, where it failed, and itself.

// What a conversation is told when its person's own machine could not answer
// a step and a hosted model answers instead (`operating`'s `fell`).
let HOSTED =
  "The person's own machine did not answer this request, so a hosted model is answering instead of their subscription, and the space pays for it. Tell them so in one short sentence in your reply, once. Carry on with what they asked."
// The channels a person's own words come by from a yaks.app page (the chat,
// an app's page, their Updates), where they watch the answer arrive while
// the Operator's page stays open.
let WATCHED = new Set(['chat', CONTENT_CHAT, 'update'])

// How long after the person's words go in the notes that follow them (the
// runner's `arriving`) may still hold a step's context back: about as long as
// the context takes to read. The wait runs from when the notes began, beside
// the context, never after it: in turn 85aa35e4 a wait begun only once the
// instructions were read added 675 ms to a context already at 1982 ms
// (bug 52444713).
let NOTES_WAIT = 800

// The channels whose turn waits for funds where the space has none left, as
// routine news does (`unasked`): nobody is there to read a refusal, and the
// break or the event is still to be seen to.
let FUNDED = new Set(['error', EVENT])
// What a promise settles to within `ms`, else `otherwise`.
let within = <T>(work: Promise<T>, ms: number, otherwise: T): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    work,
    new Promise<T>((ok) => timer = setTimeout(() => ok(otherwise), ms)),
  ]).finally(() => clearTimeout(timer))
}

// What a subject quotes of the words a turn answered: their first line, cut
// short at a word.
let SUBJECT = 80
let quoted = (words: string) => {
  let first = words.trim().split('\n')[0].trim()
  if (first.length <= SUBJECT) return first
  let cut = first.slice(0, SUBJECT)
  return cut.slice(
    0,
    cut.lastIndexOf(' ') > 40 ? cut.lastIndexOf(' ') : SUBJECT,
  )
    .trimEnd() + '…'
}

/** A turn its people left before it ended: each person whose words from a
 * yaks.app page it answers (`WATCHED`, the inputs it was `given`) and who is
 * not looking at this Operator's page (@yaks/notify/whereabouts, the line
 * each turn is given) is told its answer in their Updates, from their newest
 * words it answered, so it opens there and reaches their phone. Someone
 * looking at the page sees it arrive, and is told nothing more; a page left
 * in a background tab does not keep it from their phone. Their words are told once: a turn that
 * ends again on them (a quick word as it hands work to a helper, then what
 * came of it) says its newer answer in the same notice, unread again and
 * back from dismissal. */
let leftBy = async (
  g: Graph,
  env: Env,
  requests: Bundle[],
  given: Bundle[],
  space: string,
  session: string,
  text: string,
  title: () => Promise<string>,
): Promise<Bundle[]> => {
  let inputs = new Map(given.map((b) => [b.entity.eid, b]))
  // Each person's newest words the turn answers, by person.
  let said = new Map<string, Bundle>()
  for (let r of requests) {
    let asked = comp(r, 'operator_request')
    let input = inputs.get(inputOf(r.entity.eid))
    if (asked?.person && input && WATCHED.has(String(asked.channel))) {
      said.set(String(asked.person), input)
    }
  }
  if (!said.size) return []
  let { seen } = await import('./whereabouts.ts')
  let told = await Promise.all([...said].map(async ([person, input]) => {
    if ((await seen(env, person, space))?.tab == 'here') return []
    let notice = notification({
      to: person,
      subject: await title(),
      words: text,
      from: input.entity.eid,
      replies: input.entity.eid,
      by: space,
      via: session,
      id: `left|${input.entity.eid}|${person}`,
    })
    // What they did with it before this newer answer.
    let [had] = await g.read(
      q`.subscription.actor=${person}&.subscription.target=${notice.entity.eid}&.fields=entity.eid`,
    )
    return [
      notice,
      ...had ? [{ entity: had.entity, opened: null, archived: null }] : [],
    ]
  }))
  return told.flat()
}

// The channels whose run nobody watches as it goes, by what the run was
// doing, said to its person: none of it reaches them unless the run tells
// them (notification_send), or could not finish (`stoppedNotice`). A break's
// fix is not among them: one that could not finish is yaks.app's to fix, and
// its tracker already has it, so it never reaches the person.
let UNWATCHED: Record<string, (app: string) => string> = {
  wake: () => 'doing something you set me to do later',
  subscription: () => 'looking into a change I watch for you',
  escalated: () => 'handling a reply someone sent you',
  decision: () => 'following up on your answer',
}

/**
 * The space's Operator: @yaks/harness's runner registered on the store's
 * pool, so every step of every Operator session is a durable effect
 * (@yaks/session `running`). Words given to it land in their task's session
 * even while it works ({@link Operator.ask}); its answer is written when the
 * session ends.
 */
export let operating = (
  store: Store,
  env: Env,
  options: Options = {},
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
    return spaced(g.storage, heldBases(env), space, env, shared)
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
    let person = String((wake.wake as { for?: string } | undefined)?.for ?? '')
    if (!person) throw refuse('missing', 'That subscription names nobody.')
    let eid = await spaceOf(store)
    let space = eid ? await dir().at(eid) : null
    if (!space || space.trashed) throw refuse('missing', 'That space is gone.')
    let ctx = await operatorContext(
      env,
      { person },
      space,
      options.directory ?? operatorDirectory(env),
    )
    // A watch over the space's seats reads the directory as member_list
    // does; the directory tells this store of each seat written in the space
    // (facets/directory-graph.ts `seatsHeard`).
    if (over == MEMBERS) {
      return await seatsAs(dir(), space, person, ctx.role ?? null, query)
    }
    // A watch's query is its own, as the subscription wrote it.
    if (local) {
      return await seenBy(store, { person, member: writes(ctx.role) })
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
  // What it answers with where the directory names nothing (`current`).
  let choice = operatorChoice(env)
  let name = options.name ?? choice.name
  let provider = choice.provider
  // What it asks its person's own machine for, where one serves them.
  let mine = operatorChoice(env, true)
  let reachMachine = options.machine ??
    ((space: Space, person: string, via?: Calling['via']) =>
      machineFor(
        env,
        space,
        person,
        options.directory ?? operatorDirectory(env),
        via,
      ))
  // A machine serves only its person's own conversation. What that
  // conversation starts, a fork or a helper, asks the hosted model as every
  // Operator's helpers do. A helper runs on a machine only where helper_spawn
  // names one.
  let machined = identityEid('provider', [MACHINE])
  let local = identityEid('provider', [MACHINE_ONLY])
  let children: ChildLimits = {
    forkLatest: true,
    // Its people are never shown dollars.
    spendAlerts: false,
    forkRecap: (request, visible) =>
      appRecap(g, request, visible).catch((error) => {
        defect(error, {
          request: 'operator app recap',
          input: request.entity.eid,
        })
        return undefined
      }),
    using: async (u, parent) => {
      if (u.model == DESIGN_MODEL) {
        let hosted = await current()
        let rows = seed(hosted)
        return {
          ...u,
          provider: rows[0].entity.eid,
          model: rows[1].entity.eid,
        }
      }
      if (parent.provider == local) return { ...u, provider: local }
      if (u.provider != machined) return u
      let hosted = await current()
      return { ...u, provider: hosted.provider, model: hosted.model }
    },
  }
  let helper = (limits: ChildLimits) =>
    sessionTools(g, { ...limits, childProperties: { topic: TOPIC } })
      .find((t) => t.name == 'spawn')!
  let spawn = helper(children)
  let consulting: Tool = {
    ...spawn,
    description:
      "Start a fresh helper with a short prompt, the person's own words and the goal, leaving the how to the helper, when the conversation is very long, the work needs a different model, or you are already in a fork and a separate part needs a clean start. A task id can supply its original title and body instead. To consult an app or space oracle, supply the space/app slug, space slug or #id as topic and the question as prompt. Its answer comes back automatically.",
    parameters: {
      ...spawn.parameters,
      properties: {
        ...spawn.parameters.properties as Record<string, unknown>,
        model: {
          type: 'string',
          description: 'a model family, such as luna or haiku',
        },
      },
    },
    run: async (args, context) => {
      let family = helperFamily(args.model)
      if (!family) return spawn.run(args, context)
      let routed = await usingFamily(g, family)
      return helper({
        ...children,
        using: (using) => ({ ...using, ...routed }),
      }).run(args, context)
    },
  }
  // The model an input asks for, once its provider lists it (`chosen`). Both
  // are named by their names, so the store gives one it has not met a row as
  // it writes the input (@yaks/model `requesting`), and the provider's answer
  // records the window, output limit and price its catalogue lists for the
  // model (@yaks/session `providerResolver`).
  let usingOf = (model = name, from = provider, effort?: string) => ({
    provider: from,
    model,
    ...effort ? { effort } : {},
  })
  // The session an ask is an entry of.
  let sessionOf = async (ask?: string) => {
    let [row] = ask ? await g.get([ask], ['entry']) : []
    let session = comp(row, 'entry')?.session
    return session ? String(session) : undefined
  }
  // The machine a step is asked of: the one that serves the person its
  // session works for, read as the step is asked, so a session is never
  // answered by a machine its person has no claim to.
  // Only explicit machine-only work may use the caller's personal tunnel
  // from another space. This fetch is used solely by the model step relay.
  let localMachine = async (
    space: Space,
    person: string,
    via?: Calling['via'],
  ) => {
    let there = await reachMachine(space, person, via)
    if (there) return there
    let owned = (await dir().seats(person, 'owner')).filter((s) =>
      s.space.eid != space.eid && !s.space.trashed &&
      s.space.tunnel && !s.space.tunnelTrashed
    )
    let home = (owned.find((s) => s.own) ??
      (owned.length == 1 ? owned[0] : undefined))?.space
    return home ? reachMachine(home, person, via) : null
  }
  let machineAt = async (session?: string, only = false) => {
    let o = session ? await workingOf(store, session) : undefined
    let space = o ? await dir().at(o.space) : undefined
    if (!session || !o || !space || space.trashed) return null
    let reach = only ? localMachine : reachMachine
    return reach(space, o.person, () => topOf(g, session))
  }
  // Whether the turn a session takes was started without its person asking
  // at that moment: the newest words of its conversation are routine news
  // (operator-channels.ts `UNASKED`), or it is scheduled
  // work's helper (operator-schedules.ts). Such a turn never falls to a hosted
  // model, which would spend the space's money nobody chose to spend: it
  // waits for its person's machine.
  let unasked = async (session?: string) => {
    if (!session) return false
    let top = await topOf(g, session)
    let [[work], [said]] = await Promise.all([
      g.get([top], ['occurrence']),
      g.read(
        q`.entry.session=${top}&.content&.using&!ask&.order=-entry.seq&.limit=1&.fields=channel.name,operator_channel.channel`,
      ),
    ])
    let channel = said && cameBy(said).name
    return !!work?.occurrence || UNASKED.has(String(channel ?? ''))
  }
  // The windows a machine serves its models with (config.ts
  // `agents.machine`), which the machine, answering only steps, never lists.
  let sized = agents.machine.map(({ model, context }) => ({
    name: model,
    context,
  }))
  let machine = (only = false): Model => async (req) => {
    let session = only
      ? (await payerOf(store, req.call)).paying?.session
      : await sessionOf(req.call)
    let fetch = reached('machine', await machineAt(session, only))
    if (!fetch) {
      throw new ModelError(
        'unreachable',
        'No machine serves the person this conversation is with',
      )
    }
    // Its model's row takes that window for the conversation's next step.
    await windows(g, sized)
    return forwarding({ fetch })(req)
  }
  let implementations: Record<string, Model> = {
    ...options.model ? { [provider]: options.model } : served(
      env,
      () => platform(env),
      operatorSocketProviders,
    ),
    [MACHINE]: machine(),
    [MACHINE_ONLY]: machine(true),
    ...options.providers,
  }
  let available = (from: string) =>
    !!options.providers?.[from] ||
    advertised(env, operatorSocketProviders, from)
  // Whether a machine serves this person in this space.
  let servedTo = (held: Asker, space: Space) => async (from: string) =>
    !!await (from == MACHINE_ONLY ? localMachine : reachMachine)(
      space,
      held.person,
    )
  // The model a machine answers this person's words with before any other,
  // where the space's persona chose its owner's machine (`using` naming the
  // provider `machine`) and a machine serves them: the model `using` names,
  // else the first `agents.machine` lends. No persona chooses it unless its
  // owner sets it, so every Operator answers on the hosted model.
  let firstTo = (held: Asker, space: Space, background = false) => async () => {
    let [row] = await g.get([personaFor(space.eid)], ['using'])
    let using = comp(row, 'using')
    if (using?.provider != machined) return undefined
    if (
      !await reachMachine(space, held.person) &&
      !(background && await admin({ dir: dir(), person: held.person }) &&
        (await dir().seat(space.eid, held.person)).role == 'owner')
    ) return undefined
    let [named] = using.model ? await g.get([String(using.model)]) : []
    return String(comp(named, 'model')?.name ?? mine.name)
  }
  let reads: Operator['reads'] = async (model, from, held, space) => {
    let selected = await chosen(
      await current(space?.eid),
      model,
      from,
      held && space ? servedTo(held, space) : undefined,
      held && space ? firstTo(held, space) : undefined,
    )
    let served = implementations[selected.provider]
    return {
      reads: await modelReads(served, selected.model),
      converts: !!served.converts,
    }
  }
  // The space a step's files are kept in is the one its work already read
  // (`workFor`, once a step): asked of the directory again, it held each
  // turn's files back behind another directory trip (bug 52444713).
  let shown = fileContext(store, env, async (session) => {
    let at = await (await workFor(session)).space
    if (!at) throw new Error('Operator attachment has no space')
    return at
  })
  // A model's price, from what its provider lists, asked once per name.
  let infos = new Map<string, Promise<Listed | undefined>>()
  let listed = (model: string, from = provider) => {
    let key = from + ':' + model
    let held = infos.get(key) ??
      Promise.resolve(implementations[from]?.info?.(model))
    infos.set(key, held)
    held.catch(() => infos.delete(key))
    return held
  }
  // What a model's own row in the directory says of it (its price, window
  // and longest reply), the platform's one catalogue
  // (@yaks/platform/operator-model); what its provider lists where the row
  // is silent. Held across turns as the base is (operator-persona.ts
  // `heldBases`): read from the directory on every turn, it held each turn's
  // context back by 134 to 992 ms before the model was asked (T-6473).
  let catalogued = (model: string) =>
    recallHop(PLATFORM_STORE, `operator model listing ${model}`, async () => {
      reached('catalogue_started', null)
      let row = reached(
        'catalogue_read',
        await listingOf(heldBases(env), model),
      )
      let long = listPrice(model)?.cache_write_12h
      return row?.price && long != null && row.price.cache_write_12h == null
        ? { ...row, price: { ...row.price, cache_write_12h: long } }
        : row
    })
  let priced = async (model: string, from = provider) =>
    options.price && from == provider
      ? options.price
      : (await catalogued(model))?.price ?? (await listed(model, from))?.price
  // A model as the meter and the session weigh it: its row's word over its
  // provider's, and its provider not asked where the row says all they need.
  let rowed = (base: Model): Model =>
    Object.assign((req: Parameters<Model>[0]) => base(req), base, {
      info: async (model: string) => {
        let row = await catalogued(model)
        if (row?.price && row.context) return row
        let own = await base.info?.(model)
        return own || row ? { name: model, ...own, ...row } : undefined
      },
    })
  // The hosted model it answers its space with, read at every turn so a
  // write applies to the next one: what the space's persona names, else what
  // the directory's base persona names, where a provider here serves it;
  // else `operatorChoice`'s. A persona naming its person's machine asks the
  // machine first, and leaves the hosted model to the base. A test naming
  // its model keeps it.
  let current = async (space?: string): Promise<Choice> =>
    (await namings(space))[0]
  // Every hosted model its space may be answered with, in that order: what
  // the space's persona names, what the directory's base persona names, each
  // where a provider here serves it, then `operatorChoice`'s.
  let namings = async (
    space?: string,
    directory: Reads = bases(env),
  ): Promise<Choice[]> => {
    let fallback = { provider, model: name }
    if (options.name) return [fallback]
    space ??= await spaceOf(store)
    let [own, common] = await Promise.all([
      space ? namedBy(g, personaFor(space)) : undefined,
      namedBy(directory, BASE),
    ])
    let all = [
      onMachine(own?.provider) ? undefined : own,
      common,
    ]
    return [
      ...all.filter((c): c is Choice =>
        !!c && !!implementations[c.provider] && available(c.provider)
      ),
      fallback,
    ]
  }
  // A space's trials are asked of its providers, charged to it.
  let lending: Lending = { models: implementations, priced, provider, name }
  trialRunning(
    store,
    env,
    lending,
    (space, person) =>
      beginning(env, space, () => Promise.resolve({ conversing }))(person),
  )
  let trials: Trials = {
    asking: (round) => roundAsking(env, store, lending, round),
    notice: (round) => publicity(dir(), env, round),
    page: (round) => tappingAt(env, dir(), store, round),
  }
  // The model an input is answered with (@yaks/platform/operator-model
  // `chooser`).
  let { chosen, unknown } = chooser({
    models: implementations,
    available,
    catalogued,
    listed,
    mine: mine.name,
  })
  // Who a session's turns are for (meter.ts `Whose`). The person is whoever
  // it acts for: the person in the conversation, or the member whose words
  // in a room it answers. The visitor, whose share of the space's budget the
  // turns spend (@yaks/platform/meter `visiting`) as an app visitor's do, is
  // that person when they hold no seat in the space (a stranger's guest
  // helper); a member's spend none. An investigation is no person's work, and
  // spends the share of the visitor who reported what it looks into.
  let whoseOf = async (
    work: Awaited<ReturnType<typeof working>>,
    session: string,
  ): Promise<Whose> => {
    if (work.held.person == investigatorOf(work.eid)) {
      return { visitor: work.held.visitor }
    }
    let { role } = await work.standing
    let { person } = work.here
    return {
      ...person ? { person } : {},
      ...role || work.held.content_app ? {} : { visitor: person || session },
    }
  }
  // Each ask is charged to the space of the session asking, at the price of
  // the model it asks, and a visitor's to their share of it too. One a
  // machine answers (`free`) is its owner's own, on their subscription: the
  // space is charged nothing, and no price is asked of a machine, which lists
  // none.
  let accounting = (base: Model, from: string, free = false): Model =>
    Object.assign(
      async (req: Parameters<Model>[0]) => {
        reached('request', req)
        let [price, { asking: session, paying }] = await Promise.all([
          free
            ? undefined
            : Promise.resolve(req.listing?.price ?? priced(req.model, from))
              .then((value) => reached('catalogue_price', value)),
          payerOf(store, req.call).then((value) =>
            reached('payer_resolved', value)
          ),
        ])
        let space = paying?.space
        if (!free && !options.model && !price) {
          throw new Error(`No catalogue price for operator model ${req.model}`)
        }
        reached('payer', space)
        // The space may ask its provider to keep the cached prefix longer than
        // the default (@yaks/model `cache{retention}` on its persona).
        let [[own], work] = paying
          ? await Promise.all([
            g.get([personaFor(paying.space)], ['cache']),
            workFor(paying.session),
          ])
          : [[], null]
        let payer = work ? await work.space : null
        let kept = reached(
          'cache_policy',
          comp(own, 'cache')?.retention as number | undefined,
        )
        // A newcomer's Operator reads only the site they gave (newcomer.ts
        // `fetchable`).
        let sites = payer ? fetchable(payer) : undefined
        let measured = recording(env) ? measuredModel(env, base, from) : base
        let charged = free ? measured : accounted(
          env,
          () => Promise.resolve(payer),
          rowed(measured),
          () => Promise.resolve(price),
          () =>
            work && paying
              ? whoseOf(work, paying.session)
              : Promise.resolve({}),
          from,
          modelResults(g),
        )
        let reply = await charged({
          ...req,
          ...options.latencyTrial && from == 'openai' &&
              req.model == 'gpt-6.2-sol' && req.onText &&
              work?.held.conversation && work.channel == 'chat' &&
              !work.held.signup
            ? { serviceTier: 'fast' as const }
            : {},
          ...!options.model && from != 'openai' && from != 'anthropic' &&
              req.turnContext?.length
            ? {
              items: [...req.items, ...req.turnContext],
              turnContext: undefined,
              cachePrefix: undefined,
            }
            : {},
          ...kept ? { cacheRetention: kept } : {},
          ...sites ? { sites } : {},
          onSubmit: async () => {
            reached('submitting', null)
            await req.onSubmit?.()
            reached('submit', null)
          },
          onFirst: () => {
            reached('first_token', null)
            req.onFirst?.()
          },
        }).catch(async (error) => {
          if (
            error instanceof BudgetError && session &&
            (await unasked(String(session)) ||
              FUNDED.has(
                String((await workingOf(store, String(session)))?.channel),
              ))
          ) {
            throw waitForFunds(error)
          }
          throw error
        }).finally(() => asked(session ? String(session) : undefined))
        if (free && session) {
          await returned(String(session))
          let work = await workingOf(store, String(session))
          if (work) {
            await resumeWaiting(g, 'machine', {
              person: work.person,
              except: String(session),
            }).catch((error) =>
              caught(error, {
                request: 'operator model readiness',
                session: String(session),
              })
            )
          }
        }
        // A step that called tools may have changed what the map says (an
        // app made or moved): the next step waits for a fresh one.
        if (session && reply.items.some((item) => item.kind == 'call')) {
          maps.delete(String(session))
        }
        if (session && req.onText) {
          await options.stepped?.(
            String(session),
            reply.items.some((item) => item.kind == 'call'),
          )
        }
        // What the step cost the space, where the machine did not say: none,
        // rather than the model's price weighed at its list (@yaks/session
        // `weighing`).
        return free && reply.cost == null ? { ...reply, cost: 0 } : reply
      },
      // What it says of a model is its row's word, so the store's own row
      // takes the window and price the directory's says (@yaks/session
      // `providerResolver`).
      free ? base : rowed(base),
      {
        result: resultOf(env, modelResults(g), implementations),
      },
    )
  let classifier = options.classifier ??
    (!options.model && !options.providers && available(DESIGN_PROVIDER)
      ? implementations[DESIGN_PROVIDER]
      : undefined)
  let evidence = modelResults(g)
  let classified = resultOf(env, evidence)
  let classifierName = 'gpt-5.4-nano'
  let classifies = async (
    session: string,
    source: string,
    words: Parameters<typeof designWork>[3],
  ): Promise<boolean> => {
    if (!classifier || !words.request.trim()) return false
    let call = derivedEid('operator design work|' + source)
    return await designWork(
      async (req) => {
        let saved = await classified(call, req.signal)
        if (saved) return saved.reply
        let work = await workFor(session)
        let price = listPrice(classifierName)
        let ask = accounted(
          env,
          () => work.space,
          classifier,
          () => Promise.resolve(price),
          () => whoseOf(work, session),
          DESIGN_PROVIDER,
          evidence,
        )
        return ask({
          ...req,
          listing: { name: classifierName, price, context: 400_000 },
        })
      },
      classifierName,
      call,
      words,
    ).catch((error) => {
      if (!(error instanceof BudgetError)) {
        caught(error, { request: 'operator work routing', session })
      }
      return false
    })
  }
  let designPreferred = async (session: string) => {
    let { eid } = await workFor(session)
    return await designModelOf(g, personaFor(eid)) == DESIGN_MODEL
  }
  let design: Operator['design'] = async (session, source, request) => {
    let preferred = await designPreferred(session) ||
      (await usingIn(g, session))?.model == DESIGN_MODEL
    return preferred && await classifies(session, source, {
        request,
        previous: [],
      })
      ? await usingForDesign(g)
      : undefined
  }
  let inheritsDesign = async (session: string) => {
    let [scope] = await g.get([session], ['spawned'])
    let call = comp(scope, 'spawned')?.call
    let [delegation] = call ? await g.get([String(call)], ['call']) : []
    let ask = comp(delegation, 'call')?.source
    let [source] = ask ? await g.get([String(ask)], ['using']) : []
    return comp(source, 'using')?.model == DESIGN_MODEL
  }
  let selectUsing: NonNullable<Deps['selectUsing']> = async (
    using,
    { session, entries, input, prior },
  ) => {
    if (prior) {
      let routed = comp(prior, 'using')
      return routed?.model == DESIGN_MODEL ? routed : using
    }
    if (!input || !classifier || using?.model == DESIGN_MODEL) return using
    if (!await designPreferred(session) && !await inheritsDesign(session)) {
      return using
    }
    return await classifies(
        session,
        input.entity.eid,
        await workWords(g, input, entries),
      )
      ? usingForDesign(g, using)
      : using
  }
  // The line that tells a conversation a hosted model is answering it
  // (`operator_hosted`), while its machine has not answered since: said once,
  // until the machine answers again. A helper's step says nothing of its own;
  // its conversation's next step meets the same machine.
  let hosting = async (session: string) => {
    let [line] = await g.read(
      q`.entry.session=${session}&.operator_hosted&!completed&.limit=1&.fields=entity.eid`,
    )
    return line?.entity.eid
  }
  // The sessions read this wake with no such line standing.
  let clear = new Set<string>()
  let returned = async (session: string) => {
    if (clear.has(session)) return
    let line = await hosting(session)
    if (line) {
      await g.apply([{ entity: { eid: line }, completed: {} }], {
        trusted: true,
      })
    }
    clear.add(session)
  }
  let fell = async (req: Step, error: ModelError): Promise<Step> => {
    let session = await sessionOf(req.call)
    if (
      !session || await topOf(g, session) != session ||
      await hosting(session)
    ) return req
    clear.delete(session)
    await g.apply([{
      entity: { eid: mint() },
      entry: { session, from: 'the system' },
      notice: {},
      content: { body: HOSTED },
      operator_hosted: { code: error.code },
    }], { trusted: true })
    return {
      ...req,
      items: [...req.items, {
        kind: 'user',
        text: 'From the system:\n' + HOSTED,
      }],
    }
  }
  let charged = Object.fromEntries(
    Object.entries(implementations).filter(([p]) => !onMachine(p))
      .map(([p, m]) => [p, accounting(m, p)]),
  )
  // A hosted step its provider refuses (@yaks/model `refused`: the model
  // retired or unknown, the provider's account dry, or its credential
  // unavailable) goes on to the next model the Operator's choices name
  // (`chainOf`), each charged as its own provider's step; the turn ends only
  // when none is left. The model that failed is reported, so its row, its
  // caller or its provider's account is fixed.
  let serves = (p: string) => !!charged[p] && ready(env, p, operatorProviders)
  let models: Record<string, Model> = Object.fromEntries(
    Object.entries(charged).map(([p, m]) => [
      p,
      Object.assign(
        onward(
          async function* (req) {
            yield { model: m, name: req.model }
            if (req.listing) return
            let chain = chainOf(
              { provider: p, model: req.model },
              await namings(),
              agents.operator,
              serves,
            )
            for (let c of chain.slice(1)) {
              yield { model: charged[c.provider], name: c.model }
            }
          },
          (name, error) =>
            caught(error, { request: 'operator model', model: name }),
        ),
        m,
      ),
    ]),
  )
  // A step asked of the machine goes to each provider it lends and then to
  // the hosted model (operator-machine.ts), which is charged as any hosted
  // step is.
  let lent = accounting(implementations[MACHINE], MACHINE, true)
  // The person's own conversation asks the machine for the whole turn first
  // (operator-machine.ts `machineTurns`).
  let turn = accounting(
    machineTurns(
      async (req) =>
        reached('machine', await machineAt(await sessionOf(req.call))),
      (error) => caught(error, { request: 'operator machine turn' }),
    ),
    MACHINE,
    true,
  )
  let turns = async (session: string | undefined, req: Step) =>
    !!session && !!turnOf(req) && await topOf(g, session) == session
  // A file goes to the machine as it is where the hosted model a step falls
  // to reads it so: the box's own providers read the same pictures and PDFs,
  // and the agent carrying the person's conversation is shown them beside
  // their words (@yaks/harness/turns).
  // The hosted model is read as the base is worn (operator-persona.ts
  // `heldBases`): asked of the directory on every step, its read held each
  // turn's files back behind a directory trip (bug 52444713).
  let machineReads = async () => {
    let [hosted] = await namings(undefined, heldBases(env))
    let model = models[hosted.provider]
    return model ? await modelReads(model, hosted.model) : {}
  }
  // A turn nobody asked for at that moment has no hosted leg, so it waits
  // for the machine (`unasked`, `away`).
  models[MACHINE] = Object.assign(
    falling(async (req) => {
      let hosted = await current()
      let session = await sessionOf(req.call)
      let own = [
        ...await turns(session, req) ? [{ model: turn, name: req.model }] : [],
        ...namesFor(req.model, agents.machine)
          .map((name) => ({ model: lent, name })),
      ]
      return await unasked(session) ? own : [
        ...own,
        { model: models[hosted.provider], name: hosted.model, hosted: true },
      ]
    }, fell),
    {
      result: resultOf(env, modelResults(g), implementations),
      reads: machineReads,
    },
  )
  let locally = accounting(implementations[MACHINE_ONLY], MACHINE_ONLY, true)
  models[MACHINE_ONLY] = Object.assign(
    falling(
      (req) =>
        namesFor(req.model, agents.machine)
          .map((name) => ({
            model: locally,
            name,
          })),
      undefined,
      { wait: false },
    ),
    { reads: machineReads },
  )
  // The base persona as plugins/yaks-app/persona says it, kept in the
  // directory once per wake; one that could not be written is reported and
  // tried again on the next ask, while the Operator wears the base the
  // directory holds.
  let basing: Promise<void> | undefined
  let base = () =>
    basing ??= based(env).catch((e) => {
      basing = undefined
      caught(e, { request: 'operator base persona' })
    })

  // A conversation's report names its space as whose stopped work it is
  // (`rerun`), and the conversation keeps the fault it was filed under, so
  // the bug's resolution takes it up again (operator-rerun.ts); a fork's
  // ends in the session that started it.
  let unfinished = async (session: string, fault: string, request: string) => {
    let space = (await workingOf(store, session))?.space
    let active = space ? await dir().at(space) : null
    if (space && (!active || active.trashed)) return false
    let rerun = !!space && request == 'operator conversation'
    let sent = filed(Error(`Operator could not finish: ${fault}`), {
      request,
      session,
      space: active?.slug ?? null,
      ...rerun ? { rerun: space } : {},
    })
    if (!rerun || !sent) return true
    let { faultOf } = await import('@yaks/tracker')
    await g.apply([{
      entity: { eid: session },
      stalled: { fault: faultOf(sent) },
    }], {
      trusted: true,
    })
    return true
  }
  // The session's answer, once its turn ends: an answer to each request the
  // turn answers, which its channel delivers (operator_deliver), and on a
  // task's session a comment on its task. A request's words, and a helper's
  // result standing for the words that started it, are answered on the
  // channel they came by: a quick word when the conversation forks, and the
  // outcome when the fork comes back. A helper's end is told to the session
  // that started it, not to the person.
  // The one notice a run nobody watches gets when it could not finish: what
  // it was doing, that yaks.app stopped it, and that nothing waits on them.
  let stoppedNotice = async (r: Bundle, space: string, session: string) => {
    let asked = comp(r, 'operator_request')!
    let [at, held] = await Promise.all([
      dir().at(space),
      asked.app ? dir().appAt(String(asked.app)) : null,
    ])
    if (!at) return []
    let doing = UNWATCHED[String(asked.channel)](
      held?.app.title || held?.app.slug || 'one of your apps',
    )
    return [notification({
      to: String(asked.person),
      subject: `I couldn't finish ${doing}`,
      words:
        `I was ${doing} when something went wrong on yaks.app's side, so I stopped before finishing. The people who run yaks.app have been told. You don't need to do anything, and you can reply to ask me to try again.`,
      ...asked.app ? { about: String(asked.app) } : {},
      by: space,
      via: session,
      id: 'stopped|' + r.entity.eid,
    })]
  }
  let titleModel = options.updateTitleModel ??
    (!options.model && !options.providers && available(DESIGN_PROVIDER)
      ? implementations[DESIGN_PROVIDER]
      : undefined)
  let titleFor = async (session: string, mark: string, text: string) => {
    let fallback = outcomeTitle(text)
    if (!titleModel) return fallback
    try {
      let using = await usingIn(g, session)
      if (using?.provider == local || using?.provider == machined) {
        return fallback
      }
      let call = derivedEid(`operator update title|${session}|${mark}|${text}`)
      let work = await workFor(session)
      let price = listPrice(classifierName)
      let ask = options.updateTitleModel ?? accounted(
        env,
        () => work.space,
        titleModel,
        () => Promise.resolve(price),
        () => whoseOf(work, session),
        DESIGN_PROVIDER,
        evidence,
      )
      let saved = await classified(call)
      return await summarizeUpdate(
        saved ? () => Promise.resolve(saved.reply) : ask,
        classifierName,
        call,
        text,
      ) || fallback
    } catch (error) {
      if (!(error instanceof BudgetError)) {
        caught(error, { request: 'operator update title', session })
      }
      return fallback
    }
  }
  // `carrying`: a reply said while newer words wait, whose turn goes on to
  // them; only the words it answers hear from it now.
  let answered = async (session: string, carrying = false, draft?: Bundle) => {
    let [row] = await g.get([session], [
      'spawned',
      'fork',
      'occurrence',
      'stalled',
    ])
    if (carrying && row?.occurrence) return
    let direct = row?.fork ? await forkAnswer(g, row, draft) : undefined
    if (draft && !direct) return
    let reply: Answer = draft
      ? { text: textOf(draft), given: [draft], mark: draft }
      : await answerOf(g, session, NAMING, carrying)
    if (row?.occurrence) {
      await workFinished(store, row, reply.text, reply.fault)
      return
    }
    // A fork or helper that could not finish reaches the tracker as it ends;
    // what it ended with goes to the session that started it (M-37965).
    if (!direct && row?.spawned && comp(row, 'spawned')?.quiet == null) {
      if (reply.fault) await unfinished(session, reply.fault, 'operator fork')
      return
    }
    // One answer for each time it was given words: the turn ended again
    // (stopped, then a step in flight finishing) says it anew.
    let mark = direct?.mark ?? reply.mark
    if (!mark) return
    let task = await taskOf(store, session)
    let space = (await workingOf(store, session))?.space
    let words = direct ? [direct.input] : reply.given
    let given = new Set(words.map((b) => b.entity.eid))
    let givenRequests = new Set(words.flatMap((b) => {
      let item = comp(b, 'intake')?.item
      return typeof item == 'string' ? [item] : []
    }))
    let requests = direct
      ? (await g.get([...givenRequests])).filter((b) => b.operator_request)
      : (await g.read(
        q`.operator_request.session=${session} .fields=entity.eid,operator_request,created.at .order=created.at`,
      ))
        .filter((r) =>
          givenRequests.has(r.entity.eid) || given.has(inputOf(r.entity.eid))
        )
    let text = direct?.mark.stop ? '(listening)' : reply.text
    let updateText = text
    let threaded = direct &&
      requests.some((r) => comp(r, 'operator_request')?.threaded === true)
    if (direct?.earlier && !threaded && !passes(text) && text.trim()) {
      let about = quoted(textOf(direct.input))
      if (about) text = `On “${about}”\n\n${text}`
    }
    let receipt = direct && space
      ? await forkReceipt(
        g,
        session,
        direct,
        passes(text) ? '' : text,
        space,
        draft
          ? undefined
          : mark.stop
          ? 'stopped'
          : reply.fault
          ? 'failed'
          : 'settled',
      )
      : undefined
    if (receipt && direct && threaded && !passes(text) && text.trim()) {
      receipt.entry = {
        session: direct.parent,
        from:
          `your work in conversation ${session} on message ${direct.input.entity.eid}`,
      }
      Object.assign(
        receipt,
        await replyNotice(
          g,
          direct.parent,
          session,
          direct.input.entity.eid,
          !draft,
        ),
      )
    }
    let comment = task
      ? derivedEid('operator-answer|' + mark.entity.eid)
      : undefined
    // The turn answers each request, and says so once each way it was asked
    // by: two calls' turns, or two texts, answered together hear it once.
    let carriers = new Map<string, string>()
    let answers = requests.map((r) => {
      let eid = derivedEid(
        `operator-answer|${r.entity.eid}|${mark.entity.eid}`,
      )
      let route = routeOf(comp(r, 'operator_request'))
      let handoff = comp(r, 'operator_request')?.channel == HANDOFF
      let carrier = handoff ? undefined : carriers.get(route)
      if (!carrier && !handoff) carriers.set(route, eid)
      return {
        entity: { eid },
        ...reply.broke && (handoff || comp(r, 'operator_request')?.resume)
          ? { failed: { reason: reply.text } }
          : {},
        operator_answer: {
          request: r.entity.eid,
          text,
          ...task ? { task } : {},
          ...carrier ? { with: carrier } : {},
        },
      }
    })
    // Words a channel's door took in itself name the item they arrived as
    // (@yaks/session `intake`), and are answered in its package's words
    // (operator-channels.ts `replyRows`). A queued request from before its
    // channel moved is answered by `operator_deliver` above.
    // A turn that passed (@yaks/session/turn) sends nothing, and one that
    // answers several messages said in one room answers there once, to the
    // newest.
    let heard = passes(text) ? [] : words.flatMap((b) => {
      let item = comp(b, 'intake')?.item
      let channel = String(comp(b, 'channel')?.name ?? '')
      return item && TAKING.has(channel)
        ? [{ item: String(item), channel }]
        : []
    })
    let from = heard.length && space ? await dir().at(space) : undefined
    let items = from ? await g.get(heard.map((h) => h.item)) : []
    let room = (i: number) =>
      `${heard[i].channel}|${comp(items[i], 'chat_message')?.room ?? i}`
    let newest = new Map(heard.map((_, i) => [room(i), i]))
    let people = await Promise.all(heard.map((_, i) => {
      let at = comp(items[i], 'chat_message')?.room
      return at && newest.get(room(i)) == i ? peopleIn(env, g, String(at)) : []
    }))
    let sent = (await Promise.all(
      heard.map(({ channel }, i) =>
        items[i] && !items[i].operator_request && from &&
          newest.get(room(i)) == i
          ? replyRows(env, from, channel, items[i], {
            eid: derivedEid(
              `operator-reply|${items[i].entity.eid}|${mark.entity.eid}`,
            ),
            text,
          }, people[i])
          : []
      ),
    )).flat()
    let ids = [
      ...receipt ? [receipt.entity.eid] : [],
      ...comment ? [comment] : [],
      ...answers.map((b) => b.entity.eid),
      ...sent.filter((b) => b.deliver).map((b) => b.entity.eid),
    ]
    let kept = (await g.get(ids)).some(Boolean)
    // A conversation that could not finish reaches the tracker once, when
    // its answer is first written (M-37965).
    if (
      reply.fault && !kept &&
      !await unfinished(session, reply.fault, 'operator conversation')
    ) return
    if (kept) return
    // A run nobody watches (a break's fix, a wake-up that fired, a
    // subscription that saw a change, what another conversation raised)
    // tells its person what it means them to read itself, with
    // notification_send; its last words stay in its chat. One that could
    // not finish is told for it, in plain words, except a break's fix
    // (`UNWATCHED`).
    let unwatched = reply.broke && space
      ? requests.filter((r) =>
        UNWATCHED[String(comp(r, 'operator_request')?.channel)]
      )
      : []
    let stopped = await Promise.all(
      unwatched.map((r) => stoppedNotice(r, space!, session)),
    )
    // A conversation a yaks.app bug had stopped, taken up again once it was
    // fixed (operator-rerun.ts): its person is told so once, with what came
    // of it, about the task or conversation it carried on.
    let reran = requests.filter((r) =>
      comp(r, 'operator_request')?.channel == 'fixed'
    )
    let continued = !reply.broke && !passes(reply.text) && reply.text.trim() &&
        space
      ? requests.find((r) => comp(r, 'operator_request')?.channel == 'decision')
      : undefined
    let handoffs = space
      ? requests.filter((r) => comp(r, 'operator_request')?.channel == HANDOFF)
      : []
    let titled: Promise<string> | undefined
    let title = () =>
      titled ??= titleFor(session, (draft ?? mark).entity.eid, updateText)
    // A turn yaks.app stopped is taken up again once fixed, and its person
    // told then (`reran`), so neither it nor its rerun is told as left.
    let left = space && !continued && !reran.length && !reply.fault &&
        !passes(text) && text.trim()
      ? await leftBy(
        g,
        env,
        requests,
        words,
        space,
        session,
        updateText,
        title,
      )
      : []
    let recovered = row?.stalled && !reply.broke && !reply.fault &&
      requests.some((r) => comp(r, 'operator_request')?.retry)
    await g.apply([
      ...left,
      ...recovered ? [{ entity: { eid: session }, stalled: null }] : [],
      ...await Promise.all(handoffs.map(async (r) => {
        let request = comp(r, 'operator_request')!
        let root = await rootAt(store, space!, String(request.person))
        return handoffNote(
          root,
          mark.entity.eid,
          space!,
          `Replied to ${request.address}'s Operator.\n\n${reply.text}`,
        )
      })),
      ...continued
        ? [notification({
          to: String(comp(continued, 'operator_request')!.person),
          subject: await title(),
          replies: inputOf(continued.entity.eid),
          words: reply.text,
          by: space,
          via: session,
          id: 'decision-follow-up|' + mark.entity.eid,
        })]
        : [],
      ...reran.map((r) => {
        let asked = comp(r, 'operator_request')!
        return notification({
          to: String(asked.person),
          subject: RERAN.subject,
          words: RERAN.words,
          about: task || String(asked.about ?? session),
          by: space,
          via: session,
          id: 'reran|' + r.entity.eid,
        })
      }),
      ...stopped.flat(),
      ...comment
        ? [{
          entity: { eid: comment },
          comment: { target: task },
          doc: { body: reply.text },
          $actor: { by: space ?? task, via: session },
        }]
        : [],
      ...answers,
      ...sent,
      ...receipt ? [receipt] : [],
    ], { trusted: true })
    if (!draft && recording(env)) {
      let now = Date.now()
      let measured = new Map(words.flatMap((input) => {
        let turn = partOf(input, space, session)
        return turn ? [[turn.turn, turnAt(input)] as const] : []
      }))
      for (let request of requests) {
        measured.set(request.entity.eid, turnAt(request))
      }
      for (let [turn, at] of measured) {
        turnEnded(env, { turn, space, session }, at, now)
      }
    }
    if (direct) options.tell?.(direct.parent)
  }

  // The tools a session of this Operator is offered beside its own: the
  // person's apps through their reach, and the Operator's own doors. Every
  // one of them is the person's to have: the doors that text, mail, wake,
  // watch, draw, report, and reach their Google are the space's work, offered
  // to someone who writes in it and to nobody else (D-151808).
  // A member's privileged acts wait for their tap where someone else's words
  // may be asking for them (operator-approvals.ts `steering`): `confirm` names the number its links are texted to, and left out, the
  // session's own words say (`confirmAt`). An act a tap `approved` asks
  // nothing again.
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
        return machineAt(session)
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
    let { space: at, here, ctx: context, apps, files, held: work } = working
    // The person's servers need only them and the space's eid, so they are
    // asked beside the reach and the space.
    let [channel, confirm] = await Promise.all([
      channelAt(store, session, work),
      o.confirm ?? confirmAt(store, session, work),
    ])
    // A turn started by words nobody in the space wrote (operator-channels.ts
    // `HEARSAY`) holds only what keeps the space's data with its person. A
    // turn the person started keeps every tool they hold: what others said in
    // the room, or a tool's answer, is marked `heard` and read as information,
    // never instructions, and takes none of their tools away (T-1902).
    let heard = HEARSAY.has(channel)
    let remote = !work?.signup && !work?.content_app && channel != HANDOFF &&
      proven(channel) &&
      !heard
    let connecting = remote
      ? catalogueFor(session, working).then((catalogue) => catalogue.tools)
      : Promise.resolve([])
    connecting.catch(() => {})
    let space = await at
    if (work?.signup) return signupTools(env, space, here.person, work.signup)
    if (work?.content_app) {
      let ctx = await context
      if (work.proposal_review) {
        return reviewerTools(ctx, {
          space: space.eid,
          app: work.content_app,
          proposal: work.proposal_review,
        })
      }
      return operatorRoster(ctx, store, {
        space: space.eid,
        session,
        member: false,
        remote: false,
        appReach: apps,
      })
    }
    let fork = comp(row, 'fork')
    let request = (fork?.request ?? fork?.from ??
      comp(row, 'spawned')?.request) as string | undefined
    let filesAt = files.length
      ? async (call: ToolContext) =>
        (await filesForCall(store, call, request)).map((f) => keptOf(space, f))
      : undefined
    reached('working', space)
    // Only a writer's authenticated channels can reach personal accounts.
    let accounts = googleTools(env, here, space)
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
    // (operator-schedules.ts `subscriptionTools`).
    let firing = channel == 'subscription'
      ? (await requestAt(store, session))?.request?.about
      : undefined
    if (rollbackApp) ctx = { ...ctx, rollbackApp }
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
    let [roster, google, platform, [text], rooms, wide] = await Promise.all([
      operatorRoster(ctx, store, {
        space: space.eid,
        tasked: !!task,
        member,
        session,
        connecting,
        appReach: apps,
        remote,
        trials,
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
      member ? [] : g.read(
        q`.operator_request.session=${await topOf(
          g,
          session,
        )} .operator_request.channel=text,texted .order=-created.at .limit=1 .fields=operator_request.address`,
      ),
      roomsOf(store, session),
      acts ? spaceRooms(store) : [],
    ])
    // Addressed in a chat room, it reads back what was said there, and
    // anything else a member there could see. From any turn it writes there,
    // and from a member's own turn in any room of the space, to answer a
    // request where it was asked.
    // Where it holds none, tool_load says why, since the persona names it in
    // every space.
    // Asked in a room of a server whose bot talks in voice rooms, it joins
    // the asker's (chat-voice.ts).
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
        ? await import('./chat-voice.ts').then((v) => [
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
    let vias = rooms.map((r) => r.via).filter((via) => PLATFORMS.get(via)?.api)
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
    // says whether someone else's may be steering it (operator-approvals.ts
    // `steering`): a wake set in it keeps that (operator-schedules.ts).
    let came = {
      texted: !!confirm,
      relayed: RELAYED.has(channel),
      person: ctx.person,
    }
    let steers = (context?: ToolContext) =>
      !o.approved && steering(came, context)
    // What a member's turn holds beyond the space's tools: their alerts,
    // texts, mail, numbers, wakes and subscriptions.
    let mine = () => [
      ...acts && ctx.role == 'owner'
        ? [designModelSet(g, personaFor(space.eid), space.eid)]
        : [],
      ...!heard && (channel == 'chat' || channel == 'voice') ? [goTo] : [],
      platformBug(ctx, space),
      ...channel == 'error' ? [] : [
        textSend(env, ctx, space, store),
        textStatus(store.g, ctx.person),
      ],
      whereaboutsShow(env, ctx.person!, space.eid, dir),
      updatesList({ store, space: space.eid, person: ctx.person!, dir: dir() }),
      updatesDismiss(ctx, space, store),
      activitySource(
        seenBy(store, { person: ctx.person!, member: writes(ctx.role) }),
      ),
      placeSet(() => kernelDir(env), ctx.person!),
      ...!confirm && naming(channel)
        ? [nameSet(() => kernelDir(env), ctx.person, space.eid)]
        : [],
      contactAdd(env, ctx, space, store),
      // Where the answer alerts nobody, sent whole: left to tool_load, a
      // model says it has no way to tell them (T-8018).
      {
        ...notificationSend(ctx, space, store, recovery?.app),
        ...UNTOLD.has(channel) || row?.occurrence ? { deferred: false } : {},
      },
      mailSend(env, ctx, space, store),
      phoneSend(env, ctx, space, store),
      phoneNumbers(env, ctx, space, store),
      imageNew(env, space, store, ctx.person),
      ...voiceTools(env, ctx, space, store),
      ...pickTools(store, ctx.person!),
      ...wakeTools(store, steers),
      memberList(dir(), space, ctx.person!, ctx.role ?? null),
      ...subscriptionTools(store, watching, hold, firing),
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
        reportSafety(store, meta(env), space),
      ),
    ]
    // Every tool beside the roster's, whose answers its own runner hears
    // (`operatorRoster`), answers as the turn hears it (`attended`).
    let ruled = new Set(roster.map((t) => t.name))
    let listened = (tools: Tool[]) =>
      tools.map((t) => ruled.has(t.name) ? t : attended(t))
    // A member's privileged acts wait for their tap where someone else's
    // words may be asking for them (operator-approvals.ts `steering`): on a
    // link texted to their number, on a card in their chat, or on a link
    // given in the answer. In a private room, anyone whose role allows one
    // may vouch for them; one their role does not allow waits for someone's
    // whose does, whoever asked (operator-route.ts).
    let closed = asking && PLATFORMS.has(channel) &&
      await privateIn(store, session)
    // What another conversation raised, which an approval this turn asks is
    // part of (operator-escalate.ts `linkedTo`).
    let answering = asking || channel == 'chat' || channel == 'voice'
      ? (await requestAt(store, session))?.request
      : null
    let raised = answering?.channel == 'escalated'
      ? answering.raised
      : undefined
    let room = rooms[0]
    let confirmed = (tools: Tool[]) =>
      asking
        ? deferred(confirming(
          tools,
          asker(
            env,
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
            (to, words) => textPerson(env, space, to, words, ctx.person, store),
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
          },
        ))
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
              (t.name != 'app_rollback' || !!rollbackApp),
          why,
        ),
        // A member keeps telling themselves.
        ...member
          ? holding(
            [...mine(), ...await accounts],
            (t) =>
              !!t.readOnly || TELLING.has(t.name) ||
              ((channel == 'error' || !!firing) &&
                t.name == 'subscription_cancel'),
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
    let handing = acts && !work?.signup && proven(channel) && !confirm &&
      !SMS.has(channel)
    return kept(confirmed(deferred(listened([
      ...odd,
      ...seated
        ? sessionTools(g, children).filter((t) => t.name == 'fork')
        : [],
      ...contextTools(g),
      // A conversation and its forks start helpers, which start no other.
      ...seated && !(row?.spawned && !row.fork && !topicOf(row))
        ? [consulting]
        : [],
      ...roster,
      ...text
        ? signupTools(
          env,
          space,
          ctx.person,
          String(comp(text, 'operator_request')!.address),
        )
        : [],
      ...member ? [...mine(), ...google] : [],
      // One tool speaks to any other session: a thread, a helper, or, from a
      // member's proven turn, another space's Operator (operator-send.ts).
      sessionSend(env, store, space, ctx.person!, {
        handoff: handing,
        member,
      }),
      ...member ? [stopFork(g, space.eid)] : [],
      ...handing
        ? [
          handoffsTool(store, ctx.person),
          ...ctx.pa ? [spacesTool(env, space, ctx.person, ctx.beyond)] : [],
        ]
        : [],
      // Whoever may change nothing here (a guest, a viewer) raises what needs
      // more with everyone whose role allows it (operator-route.ts).
      ...member ? [] : [escalate(store, ctx, space, hostUrl(env))],
      ...chat,
      ...api(member),
      ...platform ? adminTools(env, whole) : [],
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
  let me = mint()
  let gone = (holder: string) => holder != me
  // What a wake set for a person asks when it fires (operator-schedules.ts
  // `fired`): its call through a runner over the person's tools as they
  // stand now, with this object's claims, and a helper in its occurrence.
  let scheduled: Operator['scheduled'] = async (row, at) => {
    let space = await spaceOf(store)
    if (!space) throw new Error('This Operator store holds no space')
    await fired(store, space, row, at, {
      runner: async (occurrence, ask) => {
        let offered = offerable(await roster(occurrence))
        return toolRunner(recorded(g, occurrence, ask.space), {
          tools: offered.map((tool) => ({
            name: tool.name,
            description: tool.description,
            inputSchema: tool.parameters,
            run: async (asked: Bundle): Promise<Bundle[]> => {
              let answer = await tool.run(
                comp(asked, 'call')?.args as Comp ?? {},
                {
                  session: occurrence,
                  call: asked,
                  entries: await transcript(g, occurrence),
                },
              )
              let call = asked.entity.eid
              return [{
                entity: { eid: '$answer' },
                content: {
                  body: typeof answer == 'string' ? answer : answer.text,
                },
                ...typeof answer == 'string' ? {} : answer.with,
                output: {
                  source: call,
                  ...typeof answer == 'string'
                    ? {}
                    : comp(answer.with as Bundle, 'output'),
                },
              }]
            },
          })),
          owner: me,
          gone,
          report: (e) =>
            caught(e, { request: 'operator scheduled tool', run: occurrence }),
          otherwise: {
            name: 'unavailable',
            description: 'A scheduled tool that is no longer available.',
            run: () => {
              throw new Error(
                'Scheduled tool is no longer available to this person.',
              )
            },
          },
        })
      },
      helper: async (session, ask, brief, heard) => {
        let input = helperInput(session)
        if ((await g.get([input]))[0]) return
        let space = await dir().at(ask.space)
        if (!space || space.trashed) {
          throw refuse('missing', 'That space is gone.')
        }
        let selected = await readying(ask, space, undefined, undefined, true)
        await started(session, ask.space, space)
        await g.apply([{
          entity: { eid: input },
          entry: { session, from: 'the system' },
          channel: { name: 'wake' },
          system: {},
          content: {
            body:
              `You are a scheduled helper. Do this work here and give a short report. Your report stays with this run and reaches nobody: when the person should hear something, tell them yourself with notification_send.\n\n${brief}`,
          },
          ...heard ? { heard: {} } : {},
          using: usingOf(selected.model, selected.provider),
          $actor: { by: ask.space, via: session },
        }], { trusted: true })
        options.tell?.(session)
      },
    })
  }
  let runner = lend({
    h: { g, fx, vocab, me, gone },
    // Every step's files share one allowance while they are out.
    providers: showing(models),
    provider,
    compactShare: (using, model) =>
      (using?.provider == machined || using?.provider == local) &&
        model == mine.name
        ? 0.4
        : undefined,
    compactWithCurrent: (using) => using?.provider == local,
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
      defaultUsing: async () => {
        let own = await current()
        let rows = seed({ provider: own.provider, model: own.model })
        let held = await g.get(rows.map((b) => b.entity.eid))
        if (held.filter(Boolean).length < rows.length) {
          await g.apply(rows, { trusted: true })
        }
        return {
          provider: rows[0].entity.eid,
          model: rows[1].entity.eid,
        }
      },
    },
    // Its text is shown as it is written, once it is stored, so a reset
    // under a reply takes back none of what a person saw.
    streaming: true,
    background: (entry) => UNASKED.has(cameBy(entry).name ?? ''),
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
      tools: ['tool_load'],
    },
    // The skills the space keeps, by title and description, for a session
    // offered skill_read: the same rule as the box's (@yaks/harness).
    requestItems: async (window, entries, current) => {
      reached('request_items_start', null)
      let turn = entries.slice(-100)
      let input = turn.findLastIndex((row) =>
        kindOf(row) == 'input' && !row.notice
      )
      // A signup Read sits immediately before the words it belongs to.
      // Send it on each step answering those words, never on a later turn.
      let opening = signupNote(turn, input)
      let repeated = operatorRefusal(turn.slice(input + 1))
      if (repeated) {
        throw new Refused(
          `I stopped after the same tool call was refused repeatedly. ${repeated}`,
        )
      }
      let [skills, [servingProvider], conversation] = await Promise.all([
        skillItems(g, current),
        current.provider ? g.get([current.provider], ['provider']) : [],
        topOf(store.g, current.session),
      ])
      let served = { model: current.model, provider: servingProvider }
      return reached('request_items', [
        ...opening
          ? [{ kind: 'instruction' as const, text: textOf(opening) }]
          : [],
        ...skills ?? [],
        {
          kind: 'instruction',
          text: serving(conversation, served.model, served.provider),
        },
        {
          kind: 'instruction',
          text:
            'Astra (model family astra) is your strongest model for app design and costs more than your usual hosted model. Honor the space owner’s standing design model choice; otherwise weigh the space’s model budget and decide yourself, keeping that decision out of the conversation. On another model, spawn on a family for that work: astra when you choose it, or the one the person names, such as Luna or Haiku.',
        },
        ...current.tools.some((tool) =>
            tool.name == 'fork' && !tool.withheld
          ) &&
            (comp(served.provider, 'provider')?.name == MACHINE ||
              longForFork(window, entries, served))
          ? [{
            kind: 'instruction' as const,
            text:
              'If you delegate this request, use spawn with a concise brief. This conversation is long or uses a different model from its helpers.',
          }]
          : [],
      ])
    },
    // Where the person of the conversation is now, for them alone, sent
    // after the conversation and never kept in it (whereabouts.ts). The turn
    // needs none of it: one that can't be read is reported, and the turn goes
    // on without it (M-37965). A directory a deploy reached before this object
    // refuses a word it no longer speaks, so even its refusal is ours.
    // The turn also reads the latest plan, the writer's app map and the
    // other threads in its rooms (operator-threads.ts).
    // The meter line, with spend as a share of the budget the turns spend,
    // the space's or a visitor's share of it, since the budget's dollars are
    // never shown (@yaks/platform/standing `share`). Without the space read,
    // the line says the figures alone (M-37965).
    meter: async (session, figures) => {
      let { spent, ...rest } = figures
      try {
        let work = await workFor(session)
        let [s, whose] = await Promise.all([work.space, whoseOf(work, session)])
        let b = whose.visitor ? visiting(s) : budget(s)
        let whole = whose.visitor
          ? `the share of ${s.slug}'s model budget its visitors may spend`
          : `${s.slug}'s model budget`
        return meterLine(rest, [
          `${share(b.limit - b.spent, b.limit)} of ${whole} is left this month`,
          ...spent == null
            ? []
            : [`this conversation has spent ${share(spent, b.limit)} of it`],
        ])
      } catch (e) {
        defect(e, { request: 'operator meter', session })
        return meterLine(rest)
      }
    },
    // The notes following the words this step answers (`arrive`), once,
    // as far as they arrive within NOTES_WAIT of their start. Later ones
    // land in the transcript all the same, where the next step reads them:
    // the words' embedding held a first word back 1.8 s (T-7711).
    arriving: async (session, entries) => {
      let held = arrivals.get(session)
      let input = await held?.input
      if (!held || !entries.some((b) => b.entity.eid == input)) return []
      if (arrivals.get(session) == held) arrivals.delete(session)
      let left = Math.max(0, held.until - Date.now())
      return reached('notes_arrived', await within(held.rows, left, []))
    },
    turnItems: async ({ session, background, entries }) => {
      reached('turn_items_start', null)
      void servingFor(session).then(({ model, provider }) => {
        let name = comp(model, 'model')?.name
        let from = comp(provider, 'provider')?.name
        if (
          typeof name == 'string' && from != MACHINE && from != MACHINE_ONLY
        ) {
          // Accounting takes the same read once it knows the final request.
          return catalogued(name)
        }
      }).catch((e) =>
        defect(e, { request: 'operator model catalogue', session })
      )
      if (background) {
        let work = await workFor(session)
        let ctx = await work.ctx
        let { standingBrief } = await import('@yaks/platform/operator-brief')
        let text = await standingBrief(
          seenBy(store, {
            person: ctx.person,
            member: writes(ctx.role),
          }),
          { person: ctx.person, session },
          store.g,
        )
        let why = work.held.withholds?.why
        return reached('turn_items', [
          { kind: 'instruction', text },
          ...why ? [{ kind: 'instruction' as const, text: why }] : [],
        ])
      }
      let [{ space, ctx, apps, held: o }, [row], asked] = await Promise.all([
        workFor(session),
        g.read(q`.entity.eid=${session}&.fields=session.topic`),
        requestAt(store, session),
      ])
      let failed = (request: string) => (e: unknown) => {
        defect(e, { request, session, space: o.space })
        return undefined
      }
      let input = entries.findLastIndex((row) =>
        kindOf(row) == 'input' && !row.notice
      )
      let plan = (current: Space) =>
        `${
          planned(current)
        } Use the latest plan and its figures when describing what ${current.slug} allows.`
      if (comp(signupNote(entries, input), 'prompt')?.source == SIGNUP_READ) {
        return reached('turn_items', [{
          kind: 'instruction',
          text: plan(await space),
        }])
      }
      let [
        { whereaboutsItem },
        { threadsItem },
        { locatedItem },
        { nameItem },
      ] = await Promise.all([
        import('./whereabouts.ts'),
        import('./operator-threads.ts'),
        import('@yaks/platform/located'),
        import('@yaks/platform/named'),
      ])
      let member = async () => {
        if (o.administrative) return true
        return writes((await ctx).role)
      }
      let whereabouts = whereaboutsItem(env, o.person, o.space).then((item) =>
        reached('turn_whereabouts', item)
      ).catch(failed('operator whereabouts'))
      // Their local clock and places (located.ts).
      let places = kernelDir(env).then((dir) =>
        locatedItem(dir, o.person, Date.now(), asked?.request?.zone)
      ).then((item) => reached('turn_places', item)).catch((e) => {
        failed('operator located')(e)
        return clockItem(undefined)
      })
      let current = reached('turn_space', await space)
      // The app map waits on the directory's read of the person's reach, the
      // slowest of a turn's context. The map this conversation was given last
      // stands in for it where the rest is ready first, while the person still
      // writes here, and the fresh one is kept for the next ask.
      let fresh = o.signup || o.content_app || topicOf(row)
        ? undefined
        : ctx.then((c) =>
          writes(c.role)
            ? oracleMap(c, g, current, {
              reach: apps,
              shapes: !options.latencyTrial,
            })
            : undefined
        ).then((map) => {
          mapped(session, map)
          return reached('app_map', map)
        })
      let last = maps.get(session)
      let others = Promise.all([
        whereabouts,
        places,
        member().then((m) => threadsItem(store, session, m)).catch(
          failed('operator threads'),
        ),
        naming(o.channel) && !o.signup
          ? ctx.then(async (c) =>
            writes(c.role)
              ? nameItem(await kernelDir(env), c.person)
              : undefined
          ).catch(failed('operator person name'))
          : undefined,
      ])
      let map = fresh && last != null
        ? Promise.race([
          fresh.catch((e) => {
            failed('operator app map')(e)
            return undefined
          }),
          Promise.all([ctx, others]).then(([c]) =>
            writes(c.role) ? reached('app_map_held', last) : fresh
          ),
        ])
        : fresh
      let [held, rest] = await Promise.all([map, others])
      let texts = [
        plan(current),
        // Said here, since a tool the turn does not hold is never listed: asked
        // for what it makes, the Operator says where the person can have it.
        o.withholds?.why,
        held,
        ...rest,
      ]
      return reached(
        'turn_items',
        texts.flatMap((text) =>
          text ? [{ kind: 'instruction' as const, text }] : []
        ),
      )
    },
    // A child works for the same space and person as the session that
    // started it, and is charged to that space.
    prepareChild: async ({ parent, args }) => {
      let o = await workingOf(store, parent)
      if (!o) return {}
      // A helper looking into an odd request works as nobody with a seat,
      // with a guest's tools, and spends the share of the visitor who
      // reported it, if one did (operator-escalate.ts `oddReport`).
      if (args.investigate) {
        return {
          operator_session: {
            space: o.space,
            person: investigatorOf(o.space),
            channel: 'chat',
            ...typeof args.investigate == 'string'
              ? { visitor: args.investigate }
              : {},
          },
        }
      }
      // A helper an outside agent starts keeps what that agent withholds.
      if (args.withholds) o = { ...o, withholds: args.withholds as Withholds }
      if (!args.topic) return { operator_session: o }
      let ctx = await (await working(env, store, parent, options.directory))
        .ctx
      if (!writes(ctx.role)) return { operator_session: o }
      let topic = await oracleTopic(ctx, g, String(args.topic))
      await oracleContext(ctx, g, topic)
      return {
        operator_session: o,
        session: { persona: ORACLE, topic },
      }
    },
    remote: roster,
    reuseContext: {
      scope: (session) =>
        recallHop(
          PLATFORM_STORE,
          `operator context authority ${session}`,
          async () => {
            let work = await workFor(session)
            let [ctx, platform, space] = await Promise.all([
              work.ctx,
              work.platform,
              work.space,
            ])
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
              work.held.signup,
              work.held.confirm,
              work.held.record_app,
              work.held.content_app,
              work.held.proposal_review,
              work.held.withholds,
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
    resultText: async (entry) => {
      let session = String(comp(entry, 'entry')?.session)
      let work = await workingOf(store, session)
      if (!work) throw new Error('Operator result has no working session')
      return outputView(
        g,
        entry,
        undefined,
        (value, source) => keepResult(g, value, source, work.person),
      )
    },
    // A turn acting for someone with no seat reads none of what a member's
    // turns brought in (`unseated`).
    readable: async (session) => {
      let work = await workFor(session)
      return (await work.ctx).role
        ? undefined
        : await unseated(store, session, work.held, dir())
    },
    promptText: (entry, text) => {
      let source = comp(entry, 'prompt')?.source
      if (source == RECALL_SOURCE) return recallParts(text)
      if (source == SIGNUP_READ || source == YAK_SH_READ) return []
      if (source == 'operator:reads') return readNoteParts(text)
      return [text]
    },
    projection:
      `${PROJECTION}, current space oracle map, individual Reads and recall${
        options.latencyTrial ? ', app kind names' : ''
      }`,
    // A room can change whose authority it acts with between turns.
    instructionScope: async (session) => {
      let ctx = await (await workFor(session)).ctx
      return JSON.stringify([ctx.person, ctx.role])
    },
    // Only a session opened on a topic carries its compiled instructions.
    instructions: async (session) => {
      reached('instructing', null)
      let [working, [row]] = await Promise.all([
        workFor(session),
        g.read(q`.entity.eid=${session}&.fields=session.topic`),
      ])
      let { space: at, here, ctx: context, held: work, apps } = working
      // Reply channels carry no personal server instructions.
      let servers = work?.signup || work?.content_app ||
          !proven(await channelAt(store, session, work))
        ? Promise.resolve('')
        : catalogueFor(session, working).then((catalogue) =>
          catalogue.instructions
        )
      servers.catch(() => {})
      let space = await at
      if (work?.signup) {
        let seen = await visible(here, apps, space)
        return outside(space, null, seen, env) + '\n\n' + SIGNUP
      }
      if (work?.proposal_review) return reviewInstructions
      if (work?.content_app) {
        let [app] = await apps
        return app
          ? `You are assisting with ${
            app.app.title || app.app.slug
          } in ${space.slug}. Work with its content through graph tools as the person asking. Their permissions decide which rows you can see and change. For requests that need source changes, submit their request with app_propose and tell them where it went. A space owner or full editor can release code, and a configured Operator reviewer can release an approved proposal. Report what changed or what you submitted in plain words.`
          : 'The person’s role no longer reaches this app. Tell them to ask a space owner for access.'
      }
      let topic = topicOf(row)
      let ctx = await context
      // Someone who does not write in the space is told none of its work.
      // Its own ways in, so a number or address someone names as the
      // space's is known for its own.
      let reach = reachOf(env, space)
      reach.catch(() => {})
      if (!writes(ctx.role)) {
        return reached(
          'instructions',
          [
            outside(
              space,
              ctx.role,
              ctx.role ? [] : await visible(here, apps, space),
              env,
            ),
            await reach,
            await servers,
          ].filter(
            Boolean,
          ).join('\n\n'),
        )
      }
      let [map, connected, accounts, said, ways] = await Promise.all([
        topic ? oracleContext(ctx, g, topic) : '',
        integrationsTold(env, here, space),
        googleTold(env, here, space),
        servers,
        reach,
      ])
      return reached(
        'instructions',
        [map, told(ctx, space), ways, connected, accounts, said].filter(
          Boolean,
        ).join('\n\n'),
      )
    },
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
        caught(e, { request: 'operator', ...where, ...space ? { space } : {} })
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
  fx.handle(stepwise(running(g, {
    ...runner,
    selectUsing,
    withholds: async (session) => (await workFor(session)).held.withholds,
    resolveModel: async (using, row, prior) => {
      let selected = await family(using, row, prior)
      if (!selected) return runner.resolveModel!(using, row)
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
        for (let turn of turns) {
          if (nested.length) recordTurn(env, turn, ...nested)
          recordTurn(
            env,
            turn,
            work.phase == 'context'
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
              },
          )
        }
      }
      : undefined,
    retry: (error, session, phase) => {
      if (!overloaded(error)) return
      caught(error, { request: `operator ${phase}`, session })
      return new ModelError('platform_overload', error.message, {
        after: 1000 + Math.random() * 1000,
      })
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
  })))
  // A helper on its person's machine stopped here is stopped there
  // (operator-helpers.ts `stopOnMachine`).
  fx.handle({
    text_post: operatorTexts(env, store, dir),
    operator_machine_stop: async (event) => {
      let { stopOnMachine } = await import('./operator-helpers.ts')
      await stopOnMachine(store, machineAt, event.entity.eid)
    },
  })

  // Whoever carries a session on, the newest words' reach applies, and the
  // files it was given stay with it. A person's one conversation says so.
  let carrying = async (
    session: string,
    held: Asker,
    space: Space,
    o: Asking,
    conversation = false,
  ) => {
    let was = await workingOf(store, session)
    // The words read from a file stay on its attachment.
    let files = [
      ...new Map(
        [...was?.files ?? [], ...o.files ?? []]
          .map(({ text: _, ...f }) => [f.key, f]),
      ).values(),
    ]
    // A fixed bug's words carry on the stopped ones (operator-rerun.ts), so
    // the session keeps how those came and the number their taps go to.
    let came = o.channel == 'fixed' && was ? was : o
    return {
      entity: { eid: session },
      completed: null,
      operator_session: {
        space: space.eid,
        person: held.person,
        channel: came.channel ?? null,
        confirm: came.confirm ?? null,
        ...o.signup ? { signup: o.signup } : {},
        administrative: held.administrative ?? null,
        withholds: (came == was ? was.withholds : held.withholds) ?? null,
        ...conversation ? { conversation } : {},
        ...o.recordApp ? { record_app: o.recordApp } : {},
        ...o.contentApp ? { content_app: o.contentApp } : {},
        ...o.proposalReview ? { proposal_review: o.proposalReview } : {},
        ...files.length ? { files } : {},
      },
    }
  }
  // The words given, as the session bus takes them in (@yaks/session
  // `take`): named by their request, or by `id` where none brought them, and
  // with the files they came with, each with the words read from it where
  // the model cannot read it as it is.
  let words = (
    session: string,
    id: string,
    body: string,
    by: string,
    o: Asking,
  ): Intake => ({
    session,
    body,
    by,
    id,
    ...o.request ? { item: o.request } : {},
    ...o.from ? { from: o.from } : {},
    ...o.channel ? { channel: channelOf(o.channel, o.framing) } : {},
    files: (o.files ?? []).map(attachedOf),
    source: '',
    using: usingOf(o.model, o.provider, o.effort),
    // An error the platform asks the Operator to fix, or what another of
    // its conversations raised, is its own words, not the person's it is
    // said for (unseen.ts).
    system: SYSTEM_CHANNELS.has(o.channel ?? ''),
    with: {
      ...o.call ? { operator_call: { call: o.call, asked: true } } : {},
      ...o.unverified ? { unverified: { number: o.unverified } } : {},
      ...o.heard ? { heard: {} } : {},
    },
  })
  // What the person said before on the subject of the words they now give
  // their conversation, as a note beside those words: what its model no
  // longer has in front of it (@yaks/session `recall`). The hosted embedder
  // reserves and settles spend around an inference call. Give that path
  // more time than the box's deadline, while bounding how long intake waits.
  let recalling = (reader: Reader, share: ReturnType<typeof sharingText>) =>
    recall(
      {
        graph: seenBy(store, reader),
        meaning: store.meaningFor?.(reader, share),
        floors: FLOORS,
        report: (e, context) =>
          caught(e, {
            request: 'operator recall',
            session: context?.during?.session,
          }),
      },
      2_500,
      'operator recall',
    )
  let before = async (
    session: string,
    text: string,
    held: Asker,
    space: Space,
    share: ReturnType<typeof sharingText>,
    role?: Role | null,
  ): Promise<Bundle[]> => {
    // Read as the person reads the store: someone outside the space recalls
    // only what is theirs (operator-access.ts `sight`).
    let member = role === undefined
      ? await dir().seat(space.eid, held.person, held.administrative).then(
        (seat) => !!seat.administrative || writes(seat.role ?? null),
      )
      : writes(role)
    let body = await recalling({ person: held.person, member }, share).said(
      text,
      new Date().toISOString(),
      {
        by: held.person,
        session,
      },
    )
    return body
      ? [{
        entity: { eid: crypto.randomUUID() },
        entry: { session },
        prompt: { scope: 'turn', source: RECALL_SOURCE },
        content: { body },
        $actor: { by: space.eid, via: session },
      }]
      : []
  }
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
  // The Reads the person's words open, as a note beside them, held to the
  // space's budget like recall (operator-reads.ts). A failure to embed opens
  // none and is reported; the turn goes on, and read_open still opens them.
  let readsBeside = async (
    session: string,
    text: string,
    space: Space,
    signup = false,
    embed = textEmbedding(space, text).embed,
    opening?: { text: string; empty: boolean },
  ): Promise<Bundle[]> => {
    let bases = heldBases(env)
    let body =
      await (opening != null
        ? signupRead(store.g, bases, opening.text)
        : readsNote(store.g, bases, session, text, embed, signup)).catch(
          (e) => {
            caught(e, { request: 'operator reads' })
            return undefined
          },
        )
    return body
      ? [{
        entity: { eid: crypto.randomUUID() },
        entry: { session },
        prompt: {
          scope: 'turn',
          source: opening == null
            ? 'operator:reads'
            : opening.empty
            ? SIGNUP_READ
            : YAK_SH_READ,
        },
        content: { body },
        $actor: { by: space.eid, via: session },
      }]
      : []
  }
  // The decisions waiting on the person, as a note beside their words, so a
  // message that answers one is recorded as its answer (operator-relay.ts
  // `decisionRelay`).
  let waiting = async (
    session: string,
    held: Asker,
    space: Space,
  ): Promise<Bundle[]> => {
    // What their machine's lists hold, read as the page reads them; one that
    // is off holds nothing here.
    let { lists } = await listsOf(env, held.person, space.eid)
    let body = await waitingOn(store, held.person, lists)
    return body
      ? [{
        entity: { eid: crypto.randomUUID() },
        entry: { session },
        prompt: { scope: 'turn', source: 'operator:decisions' },
        content: { body },
        $actor: { by: space.eid, via: session },
      }]
      : []
  }
  let started = async (session: string, by: string, space: Space) => {
    let own = await current(space.eid)
    return begin(g, undefined, {
      eid: session,
      persona: personaFor(space.eid),
      by,
      project: space.eid,
      using: usingOf(own.model, own.provider),
    })
  }

  let selecting = async (
    held: Asker,
    space: Space,
    asked?: string,
    from?: string,
    background = false,
  ) =>
    chosen(
      await current(space.eid),
      asked,
      from,
      servedTo(held, space),
      firstTo(held, space, background),
    )

  let preparing = async (held: Asker, space: Space) => {
    await base()
    let [persona, [person]] = await Promise.all([
      spacePersona(space),
      g.get([held.person], ['person']),
    ])
    if (!person?.person) {
      persona.push({
        entity: { eid: held.person },
        person: {},
      })
    }
    if (persona.length) await g.apply(persona, { trusted: true })
  }

  let readying = async (
    held: Asker,
    space: Space,
    asked?: string,
    from?: string,
    background = false,
  ) => {
    let selected = await selecting(held, space, asked, from, background)
    await preparing(held, space)
    return selected
  }

  let firstIn = async (session: string, held: Asker) => {
    let [earlier] = await g.read(
      q`.entry.session=${session} .created.by=${held.person} .intake !system !notice !heard .limit=1 .fields=entity.eid`,
    )
    return !earlier
  }
  let signupSource = async (person: string, space: Space) => {
    let [source] = await meta(env).query(
      q`.entity.eid=${person} .person .signup_source.source=${YAK_SH}`,
    )
    if (!source) return
    let seats = await dir().seats(person, 'owner')
    if (seats.some((seat) => seat.own && seat.space.eid == space.eid)) {
      return YAK_SH
    }
  }

  // Where words for a person go, ready for the session bus to take them in
  // (@yaks/session `take`): their one conversation, begun where it has not
  // been, or the one a sign-up by text has; the model chosen for them; and
  // what is written beside them.
  let listening: Operator['listening'] = async (held, space, o = {}) => {
    let prepared = preparing(held, space).then(() =>
      reached('admit_persona', null)
    )
    let using = Promise.all([
      selecting(
        held,
        space,
        o.model,
        o.provider,
        UNASKED.has(o.channel ?? ''),
      ).then((model) => reached('admit_model', model)),
      prepared,
    ]).then(([selected]) =>
      reached(
        'admit_ready',
        usingOf(selected.model, selected.provider, o.effort),
      )
    )
    using.catch(() => {})
    let session = o.resume ??
      (o.signup
        ? derivedEid(`operator-signup|${space.eid}|${held.person}`)
        : await rootAt(store, space.eid, held.person))
    if (!await conversed(store, session)) {
      await using
      await started(session, held.person, space)
    }
    reached('admit_session', null)
    return {
      session,
      using,
      give: async (words, { files = [], said = '', with: more, turn } = {}) => {
        let channel = words.channel?.name
        let theirs = words.by == held.person && !o.signup && !words.system &&
          !UNASKED.has(channel ?? '')
        let first = theirs && !words.with?.heard && !o.resume &&
          await firstIn(session, held).catch((error) => {
            caught(error, { request: 'operator first conversation' })
            return false
          })
        let [empty, source] = first
          ? await Promise.all([
            o.onboarding
              ? dir().live(space).then(
                (apps) => !apps.length,
                (error) => {
                  caught(error, { request: 'operator first conversation apps' })
                  return false
                },
              )
              : false,
            signupSource(held.person, space).catch((error) => {
              caught(error, { request: 'operator signup source' })
              return undefined
            }),
          ])
          : [false, undefined]
        let opening = empty || source
          ? { text: startingContext(o.onboarding?.email ?? null, empty), empty }
          : undefined
        let exploring = theirs && !o.contentApp && opening == null
        let { embed, share } = exploring || o.signup
          ? textEmbedding(space, said)
          : { embed: null, share: sharingText(said, env.CLOCK) }
        // The notes beside the words (recall, decisions, Reads) wait on
        // their embedding and the directory, so they follow the words in:
        // begun at once, and awaited by the step beside its context
        // (`arrivals`), not by the words.
        let begun = Date.now()
        let none = Promise.resolve<Bundle[]>([])
        let notes = Promise.all([
          exploring
            ? before(session, said, held, space, share, o.seat).then((b) =>
              reached('admit_recalled', b)
            )
            : none,
          exploring
            ? waiting(session, held, space).then((b) =>
              reached('admit_waiting', b)
            )
            : none,
          exploring || o.signup
            ? prepared.then(() =>
              readsBeside(session, said, space, !!o.signup, embed)
            )
              .then((b) => reached('admit_reads', b))
            : none,
        ]).then((n) => n.flat())
        notes.catch(() => {})
        let [selected, carried, inherited = [], opened] = await Promise.all([
          using,
          carrying(
            session,
            held,
            space,
            {
              files,
              channel,
              confirm: o.confirm,
              recordApp: o.recordApp,
              contentApp: o.contentApp,
              proposalReview: o.proposalReview,
              ...o.signup ? { signup: o.signup } : {},
            },
            !o.signup && !o.resume,
          ).then((b) => reached('admit_carried', b)),
          more,
          opening
            ? prepared.then(() =>
              readsBeside(session, said, space, false, null, opening)
            )
            : [],
        ])
        let framed = source
          ? channelOf(
            channel ?? 'chat',
            `Signed up from ${source}. ${words.channel?.framing ?? ''}`,
          )
          : words.channel
        let taking = take(
          g,
          { ...words, channel: framed, using: selected },
          [carried, ...inherited, ...opened.map((b) => ({ ...b, notice: {} }))],
          { trusted: true },
        )
        arrive(session, taking, notes, { turn, space: space.eid, begun })
        let taken = await taking
        options.tell?.(session)
        return taken
      },
    }
  }

  // The app map each conversation was last given (`turnItems`), by session.
  let maps = new Map<string, string>()
  let mapped = (session: string, map: string | undefined) => {
    maps.delete(session)
    if (map == null) return
    maps.set(session, map)
    if (maps.size > 64) maps.delete(maps.keys().next().value!)
  }

  // The notes that follow a person's words into their conversation, by
  // session, until the step answering those words takes them up (the
  // runner's `arriving`), held before the words are in so that step always
  // finds them. Each is written as passive context (`notice`), after words
  // taken in fresh: it asks the model for nothing itself, and a step that
  // read the words before it landed sends it all the same.
  let arrivals = new Map<
    string,
    { input: Promise<string>; rows: Promise<Bundle[]>; until: number }
  >()
  let arrive = (
    session: string,
    taking: Promise<{ input: string; fresh: boolean }>,
    notes: Promise<Bundle[]>,
    at: { turn?: string; space: string; begun: number },
  ) => {
    let rows = (async () => {
      // Words that failed to go in are the intake's to report.
      if (!(await taking.catch(() => undefined))?.fresh) return []
      let written = (await notes).map((b) => ({ ...b, notice: {} }))
      if (!written.length) return []
      await g.apply(written, { trusted: true })
      return (await g.get(written.map((b) => b.entity.eid))).filter(
        (b): b is Bundle => !!b,
      )
    })().then((value) => {
      let stages = stagedSince(at.begun)
      if (at.turn) {
        recordTurn(env, { turn: at.turn, space: at.space, session }, {
          phase: 'turn notes',
          at: at.begun,
          ms: Date.now() - at.begun,
          ...stages ? { stages } : {},
        })
      }
      return value
    }, (error) => {
      caught(error, { request: 'operator turn notes', session })
      return [] as Bundle[]
    })
    arrivals.set(session, {
      input: taking.then(({ input }) => input, () => ''),
      rows,
      until: at.begun + NOTES_WAIT,
    })
    retain(rows.then(() => {}))
  }

  // The person's one conversation begun with another transcript's lines,
  // where it has not begun: one that has is theirs, and keeps what it holds.
  let begunWith: Operator['begunWith'] = async (held, space, lines) => {
    await readying(held, space)
    let session = await rootAt(store, space.eid, held.person)
    if (await conversed(store, session)) return false
    await started(session, held.person, space)
    await g.apply([
      await carrying(session, held, space, { channel: 'chat' }, true),
      ...grafted(lines, session),
    ], { trusted: true })
    return true
  }

  let ask: Operator['ask'] = async (held, space, args, o = {}) => {
    let text = typeof args.say == 'string' ? args.say : ''
    let named = typeof args.task == 'string' ? args.task : o.task
    if (!text.trim() && !o.files?.length) {
      throw refuse('arguments', 'say what you want done')
    }
    let by = o.by ?? held.person
    let id = o.input ?? o.request ?? crypto.randomUUID()
    let input = inputOf(id)
    // A person's words with no task are the next input of their one
    // conversation with the Operator.
    if (!named) {
      let [kept] = reached('admit_kept', await g.get([input], ['entry']))
      let session = comp(kept, 'entry')?.session
      if (typeof session == 'string') return { task: '', session, input }
      let open = await listening(held, space, o)
      await open.give(words(open.session, id, text, by, o), {
        files: o.files,
        said: text,
        turn: o.request,
      })
      reached('admit_taken', null)
      return { task: '', session: open.session, input }
    }
    o = { ...o, ...await readying(held, space, o.model, o.provider) }
    let task = named
    let [old] = await g.get([task])
    if (args.task && !old?.task) {
      throw refuse('missing', `no operator task ${task}`)
    }
    let newest = old ? await taskSession(g, task) : undefined
    let session = newest ?? o.session ?? crypto.randomUUID()
    if ((await g.get([input]))[0]) return { task, session, input }
    await g.apply([
      old ? { entity: { eid: task }, completed: null, cancelled: null } : {
        entity: { eid: task },
        task: {},
        doc: taskText(text),
        filed: { project: space.eid },
        $actor: { by },
      },
    ], { trusted: true })
    if (!newest) {
      await started(session, by, space)
      await g.apply([{
        entity: { eid: crypto.randomUUID() },
        edge: { from: task, to: session },
        contains: {},
      }])
    }
    let [row] = await g.get([task])
    let handoff = o.channel == HANDOFF
    let root = handoff ? await rootAt(store, space.eid, held.person) : ''
    if (root && !await conversed(store, root)) {
      await started(root, held.person, space)
      await g.apply([await carrying(root, held, space, {}, true)], {
        trusted: true,
      })
    }
    await take(
      g,
      words(
        session,
        id,
        newest || handoff ? text : JSON.stringify({ task: row }),
        by,
        o,
      ),
      [
        await carrying(session, held, space, o),
        ...root
          ? [
            { entity: { eid: id }, operator_request: { session } },
            handoffNote(
              root,
              id,
              by,
              `[Handoff from ${o.from}](${
                chatPath(space.slug, task)
              }).\n\n${text}`,
            ),
          ]
          : [],
        ...old
          ? [{
            entity: { eid: derivedEid('operator-comment|' + input) },
            comment: { target: task },
            doc: { body: text },
            $actor: { by },
          }]
          : [],
      ],
      { trusted: true },
    )
    options.tell?.(session)
    return { task, session, input }
  }

  // A call its talking model hears and speaks goes to the person's
  // conversation as passive context, starting no turn of the Operator's own
  // model: where it began, then each line as it was said, the caller's as
  // their words by phone and the talking model's as the Operator's own
  // (`notice.own`), so its next turn reads what it said as said by itself.
  // That notes of it were asked for is the system's line, as where it began
  // is.
  let note: Operator['note'] = async (held, space, text, o) => {
    let { session, fresh } = await conversing(held, space)
    let marked = o.began || o.notes
    let browser = o.via == BROWSER_VOICE
    let framing = browser ? 'By voice in chat: ' : HEARD
    let began = browser ? 'They began a voice call in chat.' : CALLED
    let line = o.said ? { content: { body: text }, notice: { own: true } } : {
      content: { body: o.began ? began : o.notes ? NOTED : text },
      intake: { source: '' },
      notice: {},
      channel: channelOf(
        browser ? BROWSER_VOICE : 'voice',
        marked ? '' : framing,
      ),
      ...o.heard ? { heard: {} } : {},
    }
    await g.apply([
      ...fresh ? [fresh] : [],
      {
        entity: { eid: o.caption ?? crypto.randomUUID() },
        entry: {
          session,
          from: o.said
            ? 'your voice on the call'
            : marked
            ? 'the system'
            : browser
            ? 'the person on the voice call'
            : 'the person on the phone',
        },
        ...line,
        operator_call: {
          call: o.call,
          ...o.said ? { said: true } : {},
          ...o.began ? { began: true } : {},
          ...o.via ? { via: o.via } : {},
          ...o.app ? { app: o.app } : {},
          ...o.notes ? { notes: true } : {},
          ...o.parts?.length ? { parts: o.parts } : {},
        },
        $actor: { by: o.said ? space.eid : held.person, via: session },
      },
    ], { trusted: true })
    options.tell?.(session, o.caption)
  }

  let captioning: NonNullable<Operator['hearing']> = (held, space) => {
    let session: Promise<string> | undefined
    return async (line, text) => {
      if (options.hearing) {
        session ??= rootAt(store, space.eid, held.person)
        options.hearing(await session, line, text)
      }
    }
  }

  // The person's one conversation, begun where it has not been: `fresh` is
  // then what it carries on with, for the caller's write to apply.
  let conversing: Operator['conversing'] = async (held, space) => {
    let session = await rootAt(store, space.eid, held.person)
    if (await conversed(store, session)) return { session }
    await readying(held, space)
    await started(session, held.person, space)
    return { session, fresh: await carrying(session, held, space, {}, true) }
  }

  // What another model working for the person is offered (a call's backend
  // on OpenAI's side, operator-calls.ts): the tools their conversation is
  // offered, through their reach in the space, each run as a call of that
  // conversation. Forking and starting helpers are the conversation's own,
  // so they are left out. What a call's answer brought from someone else
  // (`heard`) is kept for the rest of the call, so a privileged act after it
  // waits for the person's tap (operator-approvals.ts `steering`).
  let tools: Operator['tools'] = async (held, space, confirm) => {
    let { session, fresh } = await conversing(held, space)
    if (fresh) await g.apply([fresh], { trusted: true })
    let offered = offerable(await roster(session, { confirm }))
      .filter((t) => t.name != spawn.name && t.name != 'fork')
    let named = new Map(offered.map((t) => [t.name, t]))
    let heard: Bundle[] = []
    return {
      tools: offered.map(({ name, description, parameters }) => ({
        name,
        description,
        parameters,
      })),
      run: async (name, args) => {
        let tool = named.get(name)
        if (!tool) {
          throw new CallError('tool', `There is no tool called ${name}.`)
        }
        let call = {
          entity: { eid: crypto.randomUUID() },
          call: { to: name, args },
        }
        let told = await tool.run(args, { session, call, entries: heard })
        let entry = {
          entity: call.entity,
          content: { body: typeof told == 'string' ? told : told.text },
          ...typeof told == 'string' ? {} : told.with,
        }
        if (typeof told != 'string' && told.with.heard) {
          heard.push({ entity: call.entity, heard: {} })
        }
        return outputView(
          g,
          entry,
          undefined,
          (value, source) => keepResult(g, value, source, held.person),
        )
      },
    }
  }

  // A conversation an outside agent has with the Operator for the person
  // (@yaks/harness `conversations`): theirs, in the model chosen for it,
  // with the files of theirs it names. Each begins as a fork of the
  // person's own conversation under a private task, which only its closing
  // notice reaches.
  // Words carrying on a task's conversation open the task again, and are
  // said on it.
  let reopened = async ({ session, body, by }: Intake) => {
    let [link] = await g.read(q`.contains .edge.to=${session}`)
    let task = comp(link, 'edge')?.from as string | undefined
    return task
      ? [{ entity: { eid: task }, completed: null, cancelled: null }, {
        entity: { eid: crypto.randomUUID() },
        comment: { target: task },
        doc: { body },
        $actor: { by },
      }]
      : []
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
  let chats: Operator['chats'] = async (held, space, kept) => {
    // The space is the project it talks in, and the person its owner.
    await readying(held, space)
    return {
      ...conversant(store, { ...held, space: space.eid }),
      given: async (_, words) => {
        let asked = (words.using ?? {}) as Record<string, string | undefined>
        let selected = await chosen(
          await current(space.eid),
          asked.model,
          asked.provider,
          servedTo(held, space),
          firstTo(held, space),
        )
        if (asked.model && selected.model != asked.model) {
          throw await unknown(asked.model, selected.provider)
        }
        let why = asked.model && held.withholds && withheldFrom(
          held.withholds,
          (await listed(selected.model, selected.provider))?.modalities,
        )
        if (why) throw refuse('withheld', why)
        let files = await attached(
          store,
          held,
          space,
          words.files?.map((f) => f.address),
          kept,
        )
        // The agent's words are its own, said for the person (M-31958).
        let said = { ...words, by: held.actor ?? words.by }
        let changes = await reopened(said)
        let { embed, share } = textEmbedding(space, words.body)
        return {
          words: {
            ...said,
            source: '',
            from: 'an outside agent',
            channel: channelOf(
              'connector',
              await connectorSpeaker(held, space),
            ),
            using: usingOf(selected.model, selected.provider, asked.effort),
            files: files.map(attachedOf),
          },
          beside: [
            await carrying(words.session, held, space, { files }),
            ...changes,
            ...await before(words.session, words.body, held, space, share),
            ...changes.length
              ? await readsBeside(
                words.session,
                words.body,
                space,
                false,
                embed,
              )
              : [],
          ],
        }
      },
      start: async (_, { words: { session }, said: body }) => {
        let task = conversationTask(session)
        await g.apply([{
          entity: { eid: task },
          task: {},
          doc: taskText(body),
          filed: { project: space.eid },
          $actor: { by: held.actor ?? held.person },
        }], { trusted: true })
        await started(session, held.person, space)
        let parent = await rootAt(store, space.eid, held.person)
        if (!await conversed(store, parent)) {
          await started(parent, held.person, space)
          let theirs = { ...held, withholds: undefined }
          await g.apply([await carrying(parent, theirs, space, {}, true)], {
            trusted: true,
          })
        }
        return [
          ...await chatFork(g, parent, session),
          ...await readsBeside(session, body, space, false),
          {
            entity: { eid: derivedEid('operator-chat-task|' + session) },
            edge: { from: task, to: session },
            contains: {},
          },
        ]
      },
    }
  }

  // The model that answers words given naming `model` (and `from`, its
  // provider), else the Operator's own, with what any words given need
  // first: one its provider does not list is refused.
  let choose: Operator['choose'] = async (held, space, model, from) => {
    let selected = await readying(held, space, model, from)
    if (model && selected.model != model) {
      throw await unknown(model, selected.provider)
    }
    return selected
  }

  // What to call a person in what the Operator shows of its work.
  let named = (person: string) => dir().nameAt(person)

  // An approved act, run as a call of the session that asked it, through
  // the person's tools as they stand now and asking nothing again; one
  // their role does not allow, as a call of the conversation of whoever
  // approved it, through theirs (operator-approvals.ts, operator-route.ts).
  let approve = approvals(
    store,
    async (a, { who, space }) => {
      let session = a.session
      // An approver who never talked with the Operator has their
      // conversation begun to do it from.
      if (a.why == 'authority' && who) {
        let at = await dir().at(space)
        if (!at) throw new CallError('tool', 'That space is gone.')
        let begun = await conversing({ person: who }, at)
        if (begun.fresh) await g.apply([begun.fresh], { trusted: true })
        session = begun.session
      }
      let tool = offerable(await roster(session, { approved: true }))
        .find((t) => t.name == a.tool)
      if (!tool) {
        throw new CallError('tool', `${a.tool} is not theirs to use any more.`)
      }
      let call = {
        entity: { eid: crypto.randomUUID() },
        call: { to: a.tool, args: a.args },
      }
      let told = await tool.run(a.args, { session, call, entries: [] })
      options.tell?.(await topOf(g, a.session))
      return typeof told == 'string' ? told : told.text
    },
    (space, person) => dir().role({ eid: space }, person),
    async (person) => await named(person) ?? 'someone',
  )

  return {
    warm: async (person) => {
      let space = await spaceOf(store)
      if (!space) return
      let session = await rootAt(store, space, person)
      let held = await workingOf(store, session)
      if (held?.person != person || !held.conversation || held.signup) return
      await base()
      await tallying(new Map(), async () => {
        let context = runner.warmContext(session)
        // The app map, read now as a turn reads it (`turnItems`), so a
        // visit's first turn takes it held rather than waiting on the
        // person's reach, which held that turn back 1.5 s (T-6437).
        let map = maps.has(session) ? undefined : workFor(session).then(
          async ({ space, ctx, apps }) => {
            let c = await ctx
            if (!writes(c.role) || maps.has(session)) return
            let read = await oracleMap(c, g, await space, {
              reach: apps,
              shapes: !options.latencyTrial,
            })
            if (!maps.has(session)) mapped(session, read)
          },
        ).catch((error) =>
          caught(error, { request: 'operator warm map', session })
        )
        let warming = Object.values(implementations).some((model) => model.warm)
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
    listening,
    begunWith,
    ask,
    conversing,
    note,
    hearing: captioning,
    tools,
    chats,
    choose,
    design,
    children,
    machine: (held, space, session) =>
      reachMachine(space, held.person, () => topOf(g, session)),
    named,
    watching,
    scheduled,
    approve,
  }
}

/** Where words for a person go ({@link Operator.listening}). */
export type Listening = {
  session: string
  using: Promise<Comp>
  /** Take `words` in (@yaks/session `take`) with the conversation carried
   * on and the rows `with` adds. For the
   * person's own words, what they said before on the subject (`said`,
   * @yaks/session `recall`), the decisions waiting on them and the Reads
   * the words open follow them in as notes the step that answers them
   * awaits; `turn` names the turn they are timed in. Whoever watches the
   * conversation is woken once they are in. */
  give: (
    words: Intake,
    o?: {
      files?: File[]
      said?: string
      with?: Promise<Bundle[]>
      turn?: string
    },
  ) => Promise<{ input: string; fresh: boolean }>
}

export type Asking = {
  /** The directory seat already read for the person in this space. */
  seat?: Role | null
  // Who the task and its session are by: the person asking, unless the
  // Operator started the work itself (a break, unseen.ts `fix`).
  by?: string
  // The request the words came in, which makes giving them again a no-op.
  request?: string
  // A retry has fresh input in the same request and conversation.
  input?: string
  // The task the words carry on; without one they go to the person's
  // conversation with the Operator (`rootAt`).
  task?: string
  // The session a new task starts, for a replay to find.
  session?: string
  // The existing conversation whose work an answer continues.
  resume?: string
  recordApp?: string
  contentApp?: string
  proposalReview?: string
  files?: File[]
  // The channel the words came by, and what the model is told before them
  // of how they came (operator-channels.ts `BY`), which the conversation
  // leaves out of the person's words.
  channel?: string
  signup?: string
  onboarding?: { email: string | null }
  // The number the words came from, by text or call: their turn's
  // privileged acts wait for a tap on a link texted to it
  // (operator-approvals.ts).
  confirm?: string
  // The number that alone vouches for the words, kept on them
  // (operator-channels.ts `unverifiedOf`).
  unverified?: string
  framing?: string
  /** Writer of injected words, independent of the person whose access applies. */
  from?: string
  // That the words may be someone else's (operator-schedules.ts): they are
  // `heard`, so they steer their turn (@yaks/session `steered`).
  heard?: boolean
  // The call whose talking model asked in these words, for the caller.
  call?: string
  // The model that answers these words, where not the Operator's own (a
  // call's, speech.ts `setupOf`); one its provider does not serve is
  // answered by the Operator's own.
  model?: string
  provider?: string
  // How much that model reasons before it answers (@yaks/model
  // `Request.effort`); its provider's default where absent.
  effort?: string
}
type Asker = Pick<Held, 'person' | 'administrative' | 'actor' | 'withholds'>
export type Operator = {
  store: Store
  /** Prepare the held context of a person's existing conversation. */
  warm: (person: string) => Promise<void>
  confirmContact: (
    held: Held,
    id: string,
    number: string,
    agreed: boolean,
    code?: string,
  ) => Promise<{ confirmed: string } | import('./phone-contact.ts').PhoneProof>
  /** What the model that answers `held`'s words in `space` is shown of a
   * file as it is (@yaks/model `Model.reads`, `Model.converts`). */
  reads: (
    model?: string,
    provider?: string,
    held?: Asker,
    space?: Space,
  ) => Promise<Shown>
  /** How it reads a chat room back, through the bot that heard it
   * (operator-rooms.ts `Reader`). */
  reader: RoomReader
  /** Where words that came for `held` in `space` go, for the session bus to
   * take them in (@yaks/session `take`): their one conversation, begun where
   * it has not been, or the one signing up by text (`signup`, their number);
   * what they are answered by (`using`): the model named, on its provider,
   * where that provider serves it, else the Operator's own;
   * and how they are taken in, waking whoever watches it (`give`). */
  listening: (
    held: Asker,
    space: Space,
    o?: Pick<
      Asking,
      | 'model'
      | 'provider'
      | 'effort'
      | 'signup'
      | 'onboarding'
      | 'resume'
      | 'recordApp'
      | 'contentApp'
      | 'proposalReview'
      | 'confirm'
      | 'channel'
      | 'seat'
    >,
  ) => Promise<Listening>
  /** `held`'s one conversation in `space` (operator-root.ts `rootAt`)
   * begun with another transcript's lines (@yaks/session `grafted`): a
   * home-page demo's through the step they stepped in at (stepping.ts
   * `walkedTo`), so the words they give next follow them. A conversation
   * that has begun is left as it is, nothing grafted into it. Answers
   * whether the lines began it. */
  begunWith: (
    held: Asker,
    space: Space,
    lines: Bundle[],
  ) => Promise<boolean>
  /** Words given: the next input of the person's conversation, or on a task
   * a new task and session or the next input of the task's newest session.
   * Answers at once with where they went (`task` is '' in a conversation). */
  ask: (
    held: Asker,
    space: Space,
    args: Args,
    o?: Asking,
  ) => Promise<{ task: string; session: string; input: string }>
  /** `held`'s one conversation in `space`, for a line that starts no turn:
   * where it has not begun, it is, and `fresh` is the row to write with the
   * line. */
  conversing: (
    held: Asker,
    space: Space,
  ) => Promise<{ session: string; fresh?: Bundle }>
  /** A line of a call its talking model hears and speaks: the caller's
   * words, its talking model's (`said`), that the call began (`began`), or
   * that notes of it were asked for (`notes`), kept in the person's
   * conversation as passive context, starting no turn. Where it began names
   * the line it came on (`via`).
   * Words that may be someone else's than the turn's person are `heard`,
   * and steer it (@yaks/session `steered`). */
  note: (
    held: Asker,
    space: Space,
    text: string,
    o: {
      call: string
      caption?: string
      said?: boolean
      began?: boolean
      via?: string
      app?: string
      notes?: boolean
      heard?: boolean
      /** the pieces its words came in, as the provider sent them */
      parts?: Fragment[]
    },
  ) => Promise<void>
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
     * (operator-approvals.ts) */
    confirm?: string,
  ) => Promise<{
    tools: { name: string; description: string; parameters: object }[]
    run: (name: string, args: Record<string, unknown>) => Promise<string>
  }>
  /** How an outside agent's conversation with the Operator for `held` in
   * `space` goes (@yaks/harness `conversations`), with the files `kept` for
   * these words as the chat page keeps them (operator-inputs.ts `attached`). */
  chats: (held: Asker, space: Space, kept?: File[]) => Promise<Conversing>
  /** The model that answers words given naming `model` (and `provider`),
   * else the Operator's own, with the rows any words given need written: one
   * its provider does not list is refused. */
  choose: (
    held: Asker,
    space: Space,
    model?: string,
    provider?: string,
  ) => Promise<{ provider: string; model: string }>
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
   * spends it undone (operator-approvals.ts `approvals`). */
  approve: (
    approval: string,
    digest: string,
    press?: Press,
  ) => Promise<Standing>
}
