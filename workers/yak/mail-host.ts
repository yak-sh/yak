// What this Worker lends the mail it sends: @yaks/mail's sending and platform
// letters over its env, its vault, its directory and the providers config.ts
// names. Mail domains are mail-domains.ts's and what arrives mail-arrivals.ts's,
// apart because a page that only writes a letter's rows compiles this file;
// lent.ts loads at the first send for the same reason.
import { vaulted, vaultOf } from '@yaks/connections/vault'
import { platformLetters } from '@yaks/mail/platform-letter'
import { sending } from '@yaks/mail/sending'
import { BOT } from '@yaks/platform/bots'
import { apex, replyTo } from '@yaks/platform/host'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { KERNEL } from '@yaks/store/meta'
import { type Post, posts } from './config.ts'
import { directoryOf } from './directory.ts'
import type { Env } from './env.ts'
import type { Owed, Signing } from '@yaks/operator/operator-mail'
import { keyed } from './platform-keys.ts'
import { meta } from './speaks.ts'

/** What a transport reads: the env the providers' options name, the deploy's
 * selection, the staging sink and the local switch. */
export type Delivery = Partial<Env>

export let {
  sink,
  diverted,
  transport,
  outgoing,
  platformPost,
  customFrom,
  hasMailSender,
  setMailSender,
  dropMailSender,
  mailSenderToken,
  appAddress,
  operatorAddress,
  sendsFrom,
} = sending<Delivery, Post>({
  apex,
  sink: (env) => env.MAIL_SINK,
  spared: BOT,
  printed: (env) => env.MAIL_DEV == '1',
  via: (env) => env.MAIL_VIA,
  vault: (env) => vaulted(env) ? vaultOf(env) : undefined,
  kinds: posts,
  store: PLATFORM_STORE,
  senders: async (env, kind, add) =>
    (await import('./lent.ts')).lent(await keyed(env), 'senders', kind, add),
  directory: (env) => env.STORE && directoryOf(env.STORE),
  connected: async (env) => {
    let [{ gmailPost }, { ctxOf }] = await Promise.all([
      import('@yaks/connections/gmail-outbox'),
      import('./connections.ts'),
    ])
    return gmailPost(ctxOf(env as Env))
  },
})

/** Whether the platform's sender can send here: the directory's pool sends
 * through the same transport. */
export let mailable = async (env: Delivery) =>
  !!(await transport(env, posts.platform)).sender

type Posting = Pick<Env, 'STORE'> & Partial<Pick<Env, 'META' | 'APEX'>>

// The write goes through `meta`, the directory's own graph when the caller
// runs inside the directory object and its door from anywhere else.
export let { letterRows, mail } = platformLetters<Posting, Pick<Env, 'APEX'>>({
  reply: replyTo,
  apply: (env, rows) => meta(env).apply(rows, KERNEL),
})

/**
 * A letter yaks.app owes a person (an invitation, a contact code), written
 * by the Operator of the space it concerns into its own store, whose pool
 * sends it from the space's address, uncounted (@yaks/operator/operator-mail
 * `owedRows`). A reply to it from anyone reaches the Operator. The letter's
 * eid.
 */
export let owe = async (
  env: Env,
  space: Signing,
  owed: Owed,
): Promise<string> => {
  let [{ spaceGraph }, { owedRows }] = await Promise.all([
    import('./build-door.ts'),
    import('./channels-host.ts'),
  ])
  let rows = owedRows(env, space, owed)
  await spaceGraph(env, space.eid, space.eid).apply(rows)
  return rows[1].entity.eid
}
