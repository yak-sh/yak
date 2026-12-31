// The Operator's pages and what they ask (@yaks/operator), over this Worker's
// directory and stores.
import { storeAnswers } from '@yaks/operator/store-answer'
import { conversationReads } from '@yaks/operator/conversation-read'
import { pageRequests } from '@yaks/operator/page-requests'
import { settingsBody } from '@yaks/operator/settings-page'
import { updatesPages } from '@yaks/operator/updates-pages'
import { dashboardPages } from '@yaks/operator/dashboard-page'
import { matchesPages } from '@yaks/operator/matches-page'
import { versionPages } from '@yaks/operator/version-page'
import { panelPages } from '@yaks/operator/panel-page'
import { chatPages } from '@yaks/operator/chat-page'
import type { Env } from './env.ts'
import { type Directory, directoryOf, walkTo } from './directory.ts'
import { chatRows } from './connections.ts'
import {
  builderOf,
  settingsAt,
  storeApply,
  storeCall,
  storeQuery,
  storeReading,
  storeSend,
} from './build-door.ts'
import { personRows } from './side.ts'
import { choicesFor } from './operator-settings.ts'
import { phoneAddress } from './phones.ts'
import { updatesDesk } from './updates.ts'
import { answered, listingOf, mentionsOf } from './operator-lists.ts'

let { socketTo, storeAnswer } = storeAnswers<Env>({
  builder: (env, space) => builderOf(env, space),
})
export { storeAnswer }

/** One conversation as a page draws it (@yaks/operator/conversation-read). */
export let conversationOf = conversationReads<Env>({
  desk: (env) => updatesDesk(env),
  mentions: (...asked) => mentionsOf(...asked),
  reading: (...asked) => storeReading(...asked),
})

/** What the Operator's page asks (@yaks/operator/page-requests). */
export let operatorAnswer = pageRequests<Env>({
  directory: (env) => directoryOf(env.STORE),
  query: (...asked) => storeQuery(...asked),
  apply: (...written) => storeApply(...written),
  send: (...sent) => storeSend(...sent),
  call: (...called) => storeCall(...called),
  socket: socketTo,
  conversation: conversationOf,
  answered: (...said) => answered(...said),
  keepFile: async (...sent) =>
    (await import('./channels-host.ts')).keepFile(...sent),
  choose: async (...chosen) => (await import('./chat.ts')).choose(...chosen),
  sampled: async (...asked) => (await import('./speech.ts')).sampled(...asked),
  located: async (...asked) =>
    (await import('./whereabouts.ts')).connected(...asked),
})

// What the pages read of a person and their space, in this Worker's directory
// and stores.
let reads = {
  desk: (env: Env, dir?: Directory) => updatesDesk(env, dir),
  lists: (...asked: Parameters<typeof listingOf>) => listingOf(...asked),
  rows: (env: Env, dir: Directory, person: string, line: string) =>
    personRows(dir, person, line, env),
  query: (...asked: Parameters<typeof storeQuery>) => storeQuery(...asked),
}

export let { updatesPage, allUpdatesPage } = updatesPages<Env>(reads)
export let dashboardPage = dashboardPages<Env>(reads)
export let matchesPage = matchesPages<Env>(reads)
export let versionPage = versionPages<Env>({
  shipped: async (env, dir, person, space, app, version) =>
    (await import('./preview.ts'))
      .issued({ env, dir, person }, space, app, { version }),
})

/** The Operator's settings (@yaks/operator/settings-page), which the dashboard
 * draws beside its side (desk-pages.ts `desk`). */
export let operatorBody = settingsBody<Env>({
  directory: (env) => directoryOf(env.STORE),
  settings: (...asked) => settingsAt(...asked),
  choices: (...asked) => choicesFor(...asked),
  bases: async (env) => {
    let [{ heldBases }, { meta }] = await Promise.all([
      import('@yaks/operator/operator-persona'),
      import('./speaks.ts'),
    ])
    return heldBases(meta(env), env.CLOCK)
  },
  rows: reads.rows,
  phone: (...asked) => phoneAddress(...asked),
  chats: async (env, dir, space) => {
    let [c, rows] = await Promise.all([
      import('./chat.ts'),
      chatRows(dir, walkTo(space.slug, space.eid)),
    ])
    return c.offers(env, space.eid, rows)
  },
})

/** The chat's pages (@yaks/operator/chat-page) over this Worker's reads. */
export let { chatPage, chatFrame, openingChat } = chatPages<Env>({
  conversation: conversationOf,
  lists: reads.lists,
  standing: async (env, person) => {
    let dir = directoryOf(env.STORE)
    let [newcomer, alerting, declined] = await Promise.all([
      dir.newcomer(person),
      dir.alerts(person),
      dir.alertsDeclined(person),
    ])
    return { newcomer: !!newcomer, alerting, declined: !!declined }
  },
})

export let panelPage = panelPages<Env>({
  conversation: conversationOf,
  seated: (env, person) => directoryOf(env.STORE).seated(person),
})
