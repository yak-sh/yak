// What this Worker lends the channels a space's Operator hears and answers on
// (@yaks/operator/operator-channels): its directory, chat bots, mail, phones
// and stores. Callers load it lazily where a page read need not.
import { attachmentTools as copying } from '@yaks/operator/operator-attachment-tool'
import * as answers from '@yaks/operator/operator-channel-answers'
import * as owed from '@yaks/operator/operator-channels'
import type { ChannelsHost } from '@yaks/operator/operator-channels-host'
import * as hearing from '@yaks/operator/operator-hearing'
import * as kept from '@yaks/operator/operator-kept'
import * as letters from '@yaks/operator/operator-mail'
import * as writers from '@yaks/operator/operator-writers'
import { legible } from '@yaks/workers-ai/documents'
import { chatHost, PLATFORMS } from './chat.ts'
import { appStore, directoryOf } from './directory.ts'
import { extractor } from './documents.ts'
import type { Env } from './env.ts'
import { customFrom, mailSenderToken, operatorAddress } from './mail-host.ts'
import { countedTexts } from './meter.ts'
import { ledger } from './model-spend.ts'
import { REBUILDING } from '@yaks/directory/newcomer'
import { meta } from './speaks.ts'
import { type Ctx, inApp } from './tool.ts'
import { fullFiles } from './usage.ts'

let lines = () => import('./operator-line.ts')
let alerts = () => import('./operator-alerts.ts')
let doors = () => import('./build-door.ts')

export let channelsHost = (env: Env): ChannelsHost => ({
  env,
  directory: () => directoryOf(env.STORE),
  meta: () => meta(env),
  get chat() {
    return chatHost(env)
  },
  ledger: () => ledger(env),
  owner: 'jeff@yak.sh',
  rebuilding: REBUILDING,
  full: (space, writes) => fullFiles(env, space, writes),
  extractor: (space, body, name, mime) =>
    extractor(env, space, body, name, mime),
  legible: (bytes) => legible(env.IMAGES, bytes),
  seen: async (...asked) =>
    (await import('./whereabouts.ts')).seen(env, ...asked),
  contentAccess: async (...asked) =>
    (await import('./operator-panel.ts')).contentAccess(env, ...asked),
  operatorFrom: async (...asked) =>
    (await import('./mail-arrivals.ts')).operatorFrom(env, ...asked),
  verified: async (address) => {
    let domain = customFrom(env, address)
    return !!domain && !!await mailSenderToken(env, domain)
  },
  operatorAddress: (space) =>
    operatorAddress(env, directoryOf(env.STORE), space),
  signingIn: async (...said) =>
    (await import('./operator-texts.ts')).signingIn(env, ...said),
  lineFor: async (...asked) => (await lines()).lineFor(env, ...asked),
  answerText: async (...said) => (await lines()).answerText(env, ...said),
  counted: (space, cost) => countedTexts(env, space, cost),
  unagreed: async (...asked) =>
    (await import('./operator-signup.ts')).unagreed(env, ...asked),
  pointed: async (...at) => (await lines()).pointed(env, ...at),
  voiced: async (...said) => {
    let [{ voiced }, { callsHost }] = await Promise.all([
      import('@yaks/operator/operator-calls'),
      import('./calls-host.ts'),
    ])
    return voiced(callsHost(env), ...said)
  },
  decisionAnswered: async (...answered) =>
    (await import('./app-operator-host.ts')).decisionAnswered(env, ...answered),
  merges: async () => (await doors()).merges(env),
  alert: async (...note) => (await alerts()).alert(env, ...note),
  unalert: async (...note) => (await alerts()).unalert(env, ...note),
  across: async () => (await doors()).acrossSpaces(env),
})

let over =
  <A extends unknown[], R>(run: (host: ChannelsHost, ...args: A) => R) =>
  (env: Env, ...args: A): R => run(channelsHost(env), ...args)
// The same, for what is done for an Operator or its store, named first.
let beside = <T, A extends unknown[], R>(
  run: (of: T, host: ChannelsHost, ...args: A) => R,
) =>
(of: T, env: Env, ...args: A): R => run(of, channelsHost(env), ...args)

export let TAKING = hearing.taking(PLATFORMS)
export let proofOf = (request: Parameters<typeof writers.proofOf>[1]) =>
  writers.proofOf(PLATFORMS, request)
export let speakersOf = over(writers.speakersOf)
export let keepFile = over(kept.keepFile)
export let fileText = over(kept.fileText)
export let letterRows = over(letters.letterRows)
export let owedRows = over(letters.owedRows)
export let replyRows = over(letters.replyRows)
export let mailSend = over(letters.mailSend)
export let safetyOf = over(owed.safetyOf)
export let channels = over(answers.channels)
export let beginning = over(hearing.beginning)
export let told = beside(hearing.told)
export let hear = beside(hearing.hear)
export let giving = beside(hearing.giving)
export let chatHeard = beside(hearing.chatHeard)
export let heardAt = beside(hearing.heardAt)
export let handleChannels = beside(owed.handleChannels)

export let attachmentTools = (env: Env) =>
  copying<Env, Ctx>({
    env,
    inApp: (ctx, args) => inApp(ctx, args, true),
    store: (space, app) => appStore(env.STORE, space, app, env),
    uploads: () => import('./uploads.ts'),
  })
