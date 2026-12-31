// What the directory's own effects do, over the stores, Operators, mail and
// payments a host lends: a sign-up counted, a sample made, an invoice issued,
// a support thread carried, the month an invite gives. The schedules a release
// seeds are ./schedules.ts.
import { issuingInvoices } from '@yaks/billing/plan-invoice'
import { rewarding } from '@yaks/billing/referral-reward'
import { catalogMove } from '@yaks/connections/graph'
import { CLEAR_FACE_TEMPLATES } from '@yaks/dashboard/space-pages'
import type { Door } from '@yaks/durable-object/door'
import type { Handler, Handlers } from '@yaks/effects'
import type { Graph, Taken } from '@yaks/graph'
import { titling } from '@yaks/identity/session'
import {
  joined,
  namedOf,
  type News,
  type Row as Joiner,
} from '@yaks/mail/owner-news'
import { vouched } from '@yaks/platform/caller'
import type { Directory } from '@yaks/platform/directory-client'
import type { Row } from '@yaks/platform/directory-row'
import type {
  App,
  Happened,
  Ledger,
  Space,
} from '@yaks/platform/directory-types'
import { type Host, url } from '@yaks/platform/host'
import type { PushTicket } from '@yaks/push/delivery'
import { line } from '@yaks/query'
import { KERNEL, type Meta } from '@yaks/store/meta'
import type { AdSettings } from '@yaks/visits/ads'
import type { Steps } from '@yaks/visits/funnel-step'
import { sampleEffects } from '@yaks/visits/visits'
import { seeded } from '@yaks/wake/seed'
import { type Connections, declared } from './connections-effects.ts'
import { directoryRows, idOf } from './directory.ts'
import { forward, ROW, schedules, toolkit } from './schedules.ts'

type Storing = Pick<Graph, 'read' | 'apply' | 'get'>
type Threads = Pick<Meta, 'query' | 'apply'>
type Sending = (
  threads: Threads,
  eid: string,
  dir: Directory,
) => Promise<unknown>
type Sampling = Parameters<typeof sampleEffects>[0]

/** What a host lends the directory's work. */
export type WorkHost = {
  /** the directory's own graph */
  graph: Storing
  now: () => number
  signUps: {
    env: Host & Steps & AdSettings
    ledger: Ledger
    /** tells the platform's owners who joined */
    news?: (
      person: string,
      of: (row: Joiner) => Promise<News | null>,
    ) => Promise<unknown>
  }
  /** what a host that reaches the app stores does in them */
  stores?: {
    store: (space: Space, app: App) => Door
    connections: Connections
    sampled: (
      space: Space,
      app: App,
      headers: Record<string, string>,
    ) => ReturnType<Sampling['stage']>
    cleared: Sampling['clear']
  }
  /** what a host that runs Operators tells them */
  operators?: {
    funded: (space: string) => Promise<unknown>
    recordEvent: (space: string, event: Happened) => Promise<unknown>
    /** chats and support threads, where people's streams are reached too */
    carries?: {
      direct: (eid: string) => Promise<unknown>
      linked: (eid: string) => Promise<unknown>
      feedback: Sending
      reply: Sending
    }
  }
  /** draws an app's icon and splash (@yaks/serving/artwork-effects) */
  artwork: Handlers
  invoice: Parameters<typeof issuingInvoices<Space>>[1]
  plans: Parameters<typeof rewarding>[1]
  /** how long until a phone message's receipt can be read, 0 once it was */
  receipted: (ticket: PushTicket) => Promise<number | null | undefined | void>
  /** sends gallery requests still waiting back to their reviewer */
  remindGallery: (dir: Directory) => Promise<unknown>
  /** titles a support thread */
  entitle: (
    threads: Threads,
    eid: string,
    dir: Directory,
    last: () => boolean,
  ) => Promise<unknown>
}

/** The directory's own decisions over its store's graph, as its door answers
 * them, for a handler that runs inside it. */
export let inStore = (graph: Storing): Directory =>
  directoryRows({
    query: async (q) =>
      (await graph.read(q) as Row[]).map((row) => ({
        ...row,
        policy: { revision: 0 },
      })),
    apply: async (entities) => await graph.apply(entities, { trusted: true }),
  })

/** The directory's work over what a host lends. */
export let directoryWork = (host: WorkHost): Handlers => {
  let dir = () => inStore(host.graph)
  let { stores, operators } = host
  let threads: Pick<Meta, 'query' | 'apply'> = {
    query: async (q) => await host.graph.read(q as Taken),
    apply: async (rows) => await host.graph.apply(rows, { trusted: true }),
  }
  let support = (send: Sending): Handler =>
  async (
    { entity },
    _tx,
    _write,
    attempt,
  ) => {
    try {
      await send(threads, entity.eid, dir())
    } catch (error) {
      await attempt?.progressed()
      throw Object.assign(
        error instanceof Error ? error : new Error(String(error)),
        { retry: { after: 60000 } },
      )
    }
  }
  return {
    sign_up: async ({ entity }) => {
      let { env, ledger, news } = host.signUps
      let [
        { signedUp, signupOf },
        { step },
        { told },
        { cameSays },
      ] = await Promise.all([
        import('@yaks/visits/arrivals'),
        import('@yaks/visits/funnel-step'),
        import('@yaks/visits/ads'),
        import('@yaks/visits/funnel'),
      ])
      await signedUp(ledger, entity.eid, {
        url: url(env, '/'),
        count: (seen) => step(env, 'signup', undefined, seen),
        tell: (ad) => told(env, ad),
        hear: news
          ? (person) =>
            news(person, async (row) => {
              let came = await signupOf(ledger, row)
              return joined(person, namedOf(row), came && cameSays(came))
            })
          : undefined,
      })
    },
    // Reached through the directory's door, so only where one is bound.
    ...stores ? declared({ connections: stores.connections }) : {},
    operator_funds: async ({ entity }) => {
      await operators?.funded(entity.eid)
    },
    ...issuingInvoices(dir().at, host.invoice),
    ...host.artwork,
    ...stores
      ? {
        ...sampleEffects({
          current: dir().appAt,
          stage: async ({ app, space }, publisher) =>
            await stores.sampled(space, app, {
              ...vouched({ ...publisher, role: 'owner' }),
              ...await titling(dir(), publisher.person),
            }),
          clear: (store) => stores.cleared(store),
        }),
        [CLEAR_FACE_TEMPLATES]: async ({ entity }) => {
          let directory = dir()
          let space = await directory.at(entity.eid)
          if (!space) return
          let failures: Error[] = []
          let retryAfter = 0
          for (let app of await directory.apps(space)) {
            try {
              await stores.store(space, app).consume(
                '/face/clear',
                async (answer) => {
                  await answer.body?.cancel()
                  if (answer.ok || answer.status == 404) return
                  if (answer.status == 429) {
                    let after = Number(answer.headers.get('retry-after')) * 1000
                    retryAfter = Math.max(
                      retryAfter,
                      Number.isFinite(after) ? after : 0,
                    )
                  }
                  throw new Error(`Store returned ${answer.status}`)
                },
                { method: 'POST' },
                KERNEL,
              )
            } catch (error) {
              let why = error instanceof Error ? error.message : String(error)
              failures.push(
                new Error(
                  `Clearing face templates in ${space.slug}/${app.slug} failed. ${why}`,
                  { cause: error },
                ),
              )
            }
          }
          if (!failures.length) return
          let error = new AggregateError(
            failures,
            failures.map((failure) => failure.message).join('\n'),
          )
          throw Object.assign(error, { retry: { after: retryAfter } })
        },
      } satisfies Handlers
      : {},
    sweep_install: async () => {
      let now = Date.now()
      await seeded(host.graph, schedules, now)
      let [wrap] = await host.graph.read(line`.entity.eid=${ROW} ?wake`)
      await host.graph.apply([...forward(wrap, now), toolkit(now)])
      // The mark is the host's alone to write, so it is a trusted write.
      await host.graph.apply([catalogMove()], { trusted: true })
    },
    remind_gallery: async () => {
      await host.remindGallery(dir())
    },
    // A phone message Expo took, until its receipt is read (@yaks/push/delivery
    // `receipted`): waited for, then let go.
    push_receipts: async ({ entity }, tx, write, attempt) => {
      let [row] = await tx.get([entity.eid], ['push_ticket'])
      let ticket = row?.push_ticket as PushTicket | undefined
      if (!ticket) return
      let wait = await host.receipted(ticket)
      if (wait) {
        if (!attempt?.defer) throw new Error('push_receipts waits only pooled')
        return await attempt.defer(wait, "Waiting for Expo's receipt")
      }
      await write([{ entity, $delete: true }])
    },
    // Carried until every place it goes took it, as trash is (@yaks/directory/effects):
    // a reply nobody hears is the one thing a support thread is for.
    ...(operators?.carries
      ? {
        badge_referral_update: async ({ entity }, tx) => {
          let [row] = await tx.get([entity.eid], [
            'badge_referral',
            'rewarded',
          ]) as Row[]
          if (!row?.badge_referral || !row.rewarded) return
          let space = idOf(row.rewarded.space)
          let directory = dir()
          let [where, origin] = await Promise.all([
            directory.at(space),
            directory.appAt(idOf(row.badge_referral.app)),
          ])
          if (!where || where.trashed) return
          let owners = await directory.owners(where)
          await Promise.all(owners.map((to) =>
            operators.recordEvent(space, {
              id: `badge-referral|${entity.eid}|${to}`,
              to,
              subject: 'Your app earned a free month',
              words: `Someone signed up through ${
                origin ? `the ${origin.app.slug} badge` : "your app's badge"
              } and built their first app. Your space earned a free month of the Plus plan.`,
            })
          ))
        },
        chat_dm_arrived: async (event) => {
          await operators.carries!.direct(event.entity.eid)
        },
        chat_linked: async (event) => {
          await operators.carries!.linked(event.entity.eid)
        },
        app_feedback: support(operators.carries.feedback),
        support_reply: support(operators.carries.reply),
      } satisfies Handlers
      : {}),
    support_title: async ({ entity }, _tx, _write, attempt) => {
      await host.entitle(
        threads,
        entity.eid,
        dir(),
        () => attempt?.last() ?? true,
      )
    },
    reward_referral: async (event) =>
      await rewarding(
        dir(),
        host.plans,
        event.entity.eid,
        new Date(host.now()).toISOString(),
      ),
  }
}
