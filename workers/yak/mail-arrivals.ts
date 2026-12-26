// What this Worker lends the mail that arrives: Email Routing's letters
// (kernel.ts `email`), those a provider hands over (mail-receipts.ts) and
// spaces' Gmail mailboxes. Where a letter goes is
// @yaks/operator/operator-letters', how it is filed @yaks/mail/arrivals'.
import { keepMail } from '@yaks/cloudflare-mail/source'
import { mailboxes } from '@yaks/connections/gmail-post'
import { copyOf } from '@yaks/directory/directory-copy'
import type { Incoming } from '@yaks/host/senders'
import {
  type Deposit,
  deposit,
  received as receiving,
} from '@yaks/mail/arrivals'
import { operatorLetters } from '@yaks/operator/operator-letters'
import { r2RawObjects } from '@yaks/platform/bucket'
import type { App, Space } from '@yaks/platform/directory-types'
import { and, eq, every, list, stringify } from '@yaks/query'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { caught } from '@yaks/workerd/defects'
import { ARRIVAL } from './config.ts'
import * as dirPart from './directory.ts'
import { appStore, directory, directoryOf } from './directory.ts'
import { bound, type Env, type Inbound } from './env.ts'
import { lent } from './lent.ts'
import { spaceMail } from './mail-domains.ts'
import { diverted, mail as post } from './mail-host.ts'
import { counted, mailSpend } from './meter.ts'
import { meta } from './speaks.ts'
import { acceptsOf, filed } from './uploads.ts'

export { Refused } from '@yaks/mail/arrivals'

let keep = (env: Env) => (mail: Incoming) =>
  keepMail(r2RawObjects(env.BLOBS), mail)

/** A letter Email Routing handed `email()`, as the arrival config.ts names
 * reads it. */
export let reading = async (m: Inbound, env: Env): Promise<Incoming> => {
  let read = (await lent(env, 'arrivals'))[ARRIVAL]
  if (!read) throw new Error(`no arrival called ${ARRIVAL} reads a letter`)
  return read(m)
}

/** File a letter in an app's mailbox. */
export let deposited = (
  env: Env,
  { space, app }: { space: Space; app: App },
  mail: Incoming,
  options?: Deposit,
): Promise<string> => {
  let store = appStore(env.STORE, space, app, env)
  let editor = metaOf(store, {
    'x-yak-person': app.eid,
    'x-yak-role': 'editor',
  })
  let accepts: ReturnType<typeof acceptsOf> | undefined
  return deposit(
    {
      keep: keep(env),
      had: async (eid) =>
        !!(await metaOf(store, KERNEL).query(
          stringify(and(eq('entity.eid', list(eid)), every())),
          { trusted: true, graves: true },
        )).length,
      apply: (rows) => metaOf(store).apply(rows, KERNEL),
      file: async ({ bytes, type, name }) =>
        await filed(
          env,
          space,
          app,
          editor,
          bytes,
          type || 'application/octet-stream',
          name,
          await (accepts ??= acceptsOf(env, space, app)),
        ),
      count: () => counted(env, space),
      used: () => spaceMail(env).used(space),
    },
    mail,
    options,
  )
}

let letters = (env: Env) =>
  operatorLetters({
    site: env,
    mailboxes: directory(bound(env.DIRECTORY, dirPart.fetch, env), {
      copy: copyOf(env),
      time: env.CLOCK,
    }),
    seats: directoryOf(env.STORE),
    meta: meta(env),
    ask: async (space) =>
      (await import('./build-door.ts')).kernelOf(env, space),
    keep: keep(env),
    keepFile: async (space, { name, type, bytes }) =>
      (await import('./operator-channels.ts')).keepFile(
        env,
        space,
        name || 'attachment',
        type || 'application/octet-stream',
        bytes,
      ),
    deposited: (at, mail, options) => deposited(env, at, mail, options),
    joined: async (...said) =>
      (await import('./identity.ts')).joined(env, ...said),
    told: async (space, telling) =>
      (await import('./build-door.ts')).recordEvent(env, space, telling),
    counted: async (space) => {
      await counted(env, space)
      await spaceMail(env).used(space)
    },
    present: async (person) =>
      (await import('./whereabouts.ts')).present(env, {
        person,
        channel: 'email',
        state: 'used',
      }),
    caught,
  })

/** One letter, taken in where its address says. */
export let arrived = (mail: Incoming, env: Env): Promise<string> =>
  letters(env).arrived(mail)

/** The letters a provider has already accepted. */
export let received = (mail: Incoming[], env: Env): Promise<string[]> =>
  receiving(mail, {
    by: 'yaks.app',
    file: (one) => arrived(one, env),
    post: post(env),
  })

/** Spaces' Gmail mailboxes (@yaks/connections/gmail-post). */
export let {
  mailboxFor,
  activeMailboxFor,
  operatorFrom,
  mailboxSender,
  pollMailbox,
  chooseMailbox,
} = mailboxes<Pick<Env, 'STORE'> & Partial<Env>>({
  ctx: async (env) => (await import('./connections.ts')).ctxOf(env),
  meta: (env) => meta(env),
  now: (env) => env.CLOCK?.now() ?? Date.now(),
  diverted: (sender, env) => diverted(sender, env),
  deposited: (env, at, mail, options) =>
    deposited(env as Env, at, mail, options),
  replied: (env, space, mail) => letters(env as Env).mailboxReply(space, mail),
  spend: (space) => mailSpend(space),
})
