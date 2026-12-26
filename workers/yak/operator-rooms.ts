// The Operator's chat rooms and connected services (@yaks/operator), over this
// Worker's chat bots and connections.
import type { ChatHost } from '@yaks/chat/host'
import * as services from '@yaks/operator/operator-integrations'
import * as leads from '@yaks/operator/operator-room-leads'
import * as lines from '@yaks/operator/operator-room-lines'
import * as reads from '@yaks/operator/operator-room-reads'
import * as tools from '@yaks/operator/operator-room-tools'
import { chatHost, PLATFORMS } from './chat.ts'
import { ctxOf, ownConnections } from './connections.ts'
import type { Env } from './env.ts'

let over =
  <A extends unknown[], R>(run: (host: ChatHost, ...args: A) => R) =>
  (env: Env, ...args: A): R => run(chatHost(env), ...args)
let platformed =
  <A extends unknown[], R>(run: (all: typeof PLATFORMS, ...args: A) => R) =>
  (...args: A): R => run(PLATFORMS, ...args)
let serving = <A extends unknown[], R>(
  run: (host: services.ServicesHost, ...args: A) => R,
) =>
(env: Env, ...args: A): R =>
  run({
    env,
    connections: ctxOf(env),
    own: (ctx, space) => ownConnections(env, ctx, space),
    chat: chatHost(env),
  }, ...args)

export let readerOf = over(reads.readerOf)
export let chatRead = over(tools.chatRead)
export let chatSend = over(tools.chatSend)
export let peopleIn = over(tools.peopleIn)
export let toMention = over(tools.toMention)
export let chatRoomSet = platformed(tools.chatRoomSet)
export let basics = platformed(leads.basics)
export let roomsBy = platformed(lines.roomsBy)
export let apiCall = serving(services.apiCall)
export let integrationsTold = serving(services.integrationsTold)
