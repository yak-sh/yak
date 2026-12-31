// What this Worker lends a mail provider's calls: its signed notices at
// `/mail/<via>` (@yaks/mail/noticed) and the box's door at `/mail/resend-box`
// (@yaks/resend/box-door). Taking a letter in is mail-arrivals.ts's, loaded
// only when a call brings one: most are delivery receipts.
import type { Incoming } from '@yaks/host/senders'
import { noticed } from '@yaks/mail/noticed'
import { DIRECTORY, PLATFORM_STORE } from '@yaks/platform/names'
import { and, eq, every, list, stringify } from '@yaks/query'
import { door } from '@yaks/resend/box-door'
import { queue } from '@yaks/resend/box-queue'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { background, caught, observer } from '@yaks/workerd/defects'
import { left, waiting } from '@yaks/workerd/waits'
import type { Env } from './env.ts'
import { lent } from './lent.ts'
import { spaceMail } from './mail-domains.ts'
import { dropMailSender, hasMailSender, setMailSender } from './mail-host.ts'
import { storeOf } from './speaks.ts'

let received = async (mail: Incoming[], env: Env) =>
  (await import('./mail-arrivals.ts')).received(mail, env)

// The rows held of `eids`, read whoever their readers are, the deleted too.
let holding = (eids: string[]) =>
  stringify(and(eq('entity.eid', list(...eids)), every()))
let whole = { trusted: true, graves: true } as const

/** The work left for the box's Resend duty (@yaks/resend/box-door). */
export let boxMail = (env: Pick<Env, 'BLOBS'>) => queue(env.BLOBS)

/** A provider's notice, posted at `/mail/<via>`. */
export let receipts = async (
  request: Request,
  env: Env,
  via: string,
): Promise<Response> => {
  let { spaceGraph } = await import('./build-door.ts')
  return noticed(request, via, {
    notices: await lent(env, 'notices'),
    pending: env.RESEND_BOX_BRIDGE_SECRET
      ? (email, original) => boxMail(env).arrival(email, original)
      : undefined,
    received: (mail) => received(mail, env),
    operator: (space) => spaceGraph(env, space),
    store: (name) => {
      let graph = metaOf(
        storeOf(env.STORE, name == PLATFORM_STORE ? DIRECTORY : name),
        KERNEL,
      )
      return {
        get: (eids) => graph.query(holding(eids), whole),
        apply: (rows) => graph.apply(rows, KERNEL),
      }
    },
    caught,
  })
}

/** The box's door, at `/mail/resend-box`. */
export let box = (request: Request, env: Env): Promise<Response> =>
  door(request, {
    secret: env.RESEND_BOX_BRIDGE_SECRET,
    queue: boxMail(env),
    keys: {
      has: (name) => hasMailSender(env, name),
      keep: (name, verified, token) =>
        setMailSender(env, name, verified, token),
      drop: (name) => dropMailSender(env, name),
    },
    publish: async (name, records) => {
      await spaceMail(env).publish(name, records)
      let [{ publishMail }, { domainsAt }] = await Promise.all([
        import('@yaks/directory/domain-zone'),
        import('./domains.ts'),
      ])
      await publishMail(domainsAt(env), name, records)
    },
    received: (mail) => received(mail, env),
    outside: { fetch: env.MAIL_FETCH, observe: observer() },
    caught,
    during: (run) => {
      let work = waiting('resend_box_completion_wait', run)
      background(work.catch(() => {}))
      return work
    },
    left,
    clock: env.CLOCK,
  })
