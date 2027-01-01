import { described, holds } from '@yaks/connector/app-roster'
import { appEntry, listed, told } from './standing.ts'
import {
  type Options as RuntimeOptions,
  type Runtime,
  runtime,
} from '@yaks/operator/operator-runtime'
import { operatorFollowed } from './app-following.ts'
import {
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
} from '@yaks/operator/operator-measure'
import { fetchable } from '@yaks/directory/newcomer'
import { platform, ready, served } from './providers.ts'
import { advertised } from './provider-names.ts'
import {
  attached,
  fileContext as fileContextWith,
  PROJECTION,
  showing,
} from '@yaks/operator/operator-inputs'
import { agents, operatorProviders, operatorSocketProviders } from './config.ts'
import { directoryOf } from './directory.ts'
import {
  localReach,
  openOperatorContext,
  operatorContext,
  type OperatorCtx,
  operatorDirectory,
} from './operator-context.ts'
import { NAMING } from '@yaks/operator/operator-conversations'
import { inReach } from './declared.ts'
import { connected, reaching } from './agent.ts'
import { coded } from './agent-code.ts'
import {
  connectedCatalogue,
  connectedTools,
  runConnectedCommand,
} from './connected-mcp.ts'
import { listsOf } from './operator-lists.ts'
import { ledger } from '@yaks/connector/call-ledger'
import type { Env } from './env.ts'
import { type Ctx, inSpace } from './tool.ts'
import { platformFault } from './unseen.ts'
import { meta } from './speaks.ts'
import { needed } from './tools.ts'
import { accountOf } from './meter.ts'
import { hearing } from './refusals.ts'
import { embedder, FLOORS } from './embedding.ts'
import { withheld } from '@yaks/billing/withheld'
import { embeddings } from './metered.ts'
import { asIs, madeFiles } from '@yaks/operator/operator-kept'
import {
  beginning,
  fileText,
  giving,
  keepFile,
  mailSend,
  proofOf,
  replyRows,
  safetyOf,
  speakersOf,
  TAKING,
} from './channels-host.ts'
import { fire, tellAnswer } from '@yaks/operator/operator-hearing'
import { fromWhom, speaker } from '@yaks/operator/operator-writers'
import { acrossSpaces, attachmentBytes } from './build-door.ts'
import { reviewerTools } from '@yaks/operator/operator-proposal'
import { operatorTexts, textPerson, textSend } from './operator-texts.ts'
import { kept as kernelDir, whereaboutsShow } from './whereabouts.ts'
import type { Asking } from '@yaks/operator/operator-approval-ask'
import { approvalLink } from '@yaks/operator/operator-approval-link'
import { heardIn, unvouched } from '@yaks/operator/operator-heard'
import { inApp, readIn } from '@yaks/operator/operator-graph-tools'
import { confirmTextContact, contactAdd } from './operator-contacts.ts'
import { formsTold, formTools } from './operator-signup.ts'
import { notificationSend, updatesDismiss } from './operator-alerts.ts'
import {
  chatRead,
  chatRoomSet,
  chatSend,
  peopleIn,
  readerOf,
} from './operator-rooms.ts'
import { PLATFORMS } from './chat.ts'
import { phoneNumbers, phoneSend } from './operator-line.ts'
import { imageNew } from './operator-images.ts'
import { voiceTools } from '@yaks/operator/operator-voices'
import { keyed } from './platform-keys.ts'
import { ownKey, speaking } from './speech.ts'
import { googleAccounts, googleTold, googleTools } from './operator-google.ts'
import { apiCall, integrationsTold } from './operator-rooms.ts'
import {
  finished as workFinished,
  fired as fireWith,
} from '@yaks/operator/operator-schedules'
import { browserTools, PICTURE } from './operator-browser.ts'
import { APP_CULTURE } from '../../plugins/yaks-app/content.ts'
import { PERSONA } from './content.ts'
import { choices } from '@yaks/speech/choices'
import { onHere } from '@yaks/serving/speech-account'
import type { OracleHost } from '@yaks/operator/operator-oracles'
import { instructions } from '../../plugins/yaks-app/guide.ts'
import type { Reach } from './reach.ts'
import { appConnections } from './connection-tools.ts'

export type { Operator, Wakes } from '@yaks/operator/operator-runtime'
export { operatorContext } from './operator-context.ts'
export type Options = RuntimeOptions<Ctx>

/** What the Operator's topics of spaces and apps are read from: the person's
 * reach, what each app says about itself, a space's memories and the guide. */
export let oracles: OracleHost<Ctx, Reach> = {
  reach: (ctx) => inReach(ctx),
  listed: (ctx, reach, scope) => listed(ctx, reach, scope),
  holds: (kinds) => holds(kinds),
  entry: (ctx, space, app) => appEntry(ctx, space, app),
  told: (ctx, space) => told(ctx, space),
  guide: (ctx) => instructions(ctx.env),
}

/** How an act waiting for a tap reaches the person, and its signed link. */
export let approvalAsking = (env: Env): Asking => ({
  directTo: async (...args) =>
    (await import('./chat.ts')).directTo(env, ...args),
  platform: (via) => Promise.resolve(PLATFORMS.get(via)),
  link: (...args) => {
    if (!env.SESSION_SECRET) throw new Error('SESSION_SECRET is not set')
    return approvalLink(env, env.SESSION_SECRET, ...args)
  },
})

type Hosted = Runtime<Env, Ctx>
let made: Hosted | undefined
// Some of the tool providers also route calls into the Operator. Bind their
// exports on the first call, after the platform modules have loaded.
let hosted = (): Hosted =>
  made ??= runtime<Env, Ctx, OperatorCtx>({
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
    fileContext: (store, env, spaceOf) =>
      fileContextWith(store, {
        bytes: env.BLOBS,
        clock: env.CLOCK,
        asIs,
        fileText: (space, file) => fileText(env, space, file),
      }, spaceOf),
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
    reviewerTools: (ctx, scope) =>
      reviewerTools<Ctx>(
        async () => (await import('./tools.ts')).TOOLS,
        ctx,
        scope,
      ),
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
    voiceTools: (...asked) =>
      voiceTools(
        { keyed, ownKey, speaking, keepFile, attachmentBytes },
        ...asked,
      ),
    googleAccounts,
    googleTold,
    googleTools,
    apiCall,
    integrationsTold,
    workFinished,
    fired: (store, space, row, at, capabilities) =>
      fireWith(store, space, row, at, { ...capabilities, fire }),
    browserTools,
    PICTURE,
    shippedPersona: { files: PERSONA, culture: APP_CULTURE },
    choices: (env, space) => choices(onHere(env), space),
    oracles,
    appConnections,
    phones: () => import('./phones.ts'),
    connections: () => import('./connections.ts'),
    support: () => import('./feedback.ts'),
    tunnel: () => import('./tunnel.ts'),
    voice: async () => {
      let [{ voiceJoin, voiceNotes }, { callsHost }] = await Promise.all([
        import('@yaks/operator/operator-voice-rooms'),
        import('./calls-host.ts'),
      ])
      return {
        voiceJoin: (env, ...asked) => voiceJoin(callsHost(env), ...asked),
        voiceNotes: (store, space, note, env) =>
          voiceNotes(callsHost(env), store, space, note),
      }
    },
    whereabouts: () => import('./whereabouts.ts'),
  })

export let memberList: Hosted['memberList'] = (...args) =>
  hosted().memberList(...args)
export let operating: Hosted['operating'] = (...args) =>
  hosted().operating(...args)
export let operatorChoice: Hosted['operatorChoice'] = (...args) =>
  hosted().operatorChoice(...args)
export let operatorRoster: Hosted['operatorRoster'] = (...args) =>
  hosted().operatorRoster(...args)
export let platformBug: Hosted['platformBug'] = (...args) =>
  hosted().platformBug(...args)
