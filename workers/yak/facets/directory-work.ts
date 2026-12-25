// The directory's own schedules, seeded by one start-up run a release: each
// domain's calendar job, tagged with the sweep that does it (sweep-vocab.ts),
// the wrap pass brought forward to the release's moment, since a release
// owes every app worker its wrapper (@yaks/release/rewrap), and the toolkit pass, since
// a release that changed a toolkit package owes apps its compile (@yaks/release/effects
// `keep_toolkit`). One run and one write for all
// of them, where a run each would cost the release its pool bookkeeping five
// times over. And the month an invite gives once its invitee builds their
// first app (referral-reward.ts).
import { type Row } from '@yaks/platform/directory-row'
import { derivedEid } from '@yaks/graph/identity'
import type { Taken } from '@yaks/graph'
import { purgeEntities } from '@yaks/graph/trash'
import { line } from '@yaks/query'
import type { Handler, Handlers } from '@yaks/effects'
import type { Options } from './store.ts'
import { seeded, type Wake } from '../wake.ts'
import { DAILY as GIT } from '../git.ts'
import { EVERY as KILLS } from '@yaks/directory/kills'
import { DAILY as TRASH } from '@yaks/directory/trash'
import { DAILY as WRAP, forward, ROW } from '@yaks/release/rewrap'
import { CLEAR_FACE_TEMPLATES } from '@yaks/platform/space-pages'
import { appStore, directoryRows, idOf } from '../directory.ts'
import { KERNEL, type Meta } from '@yaks/platform/meta'
import { sampleEffects } from '@yaks/visits/visits'
import { cleared, sampled } from '../sample.ts'
import { titling } from '../session.ts'
import { vouched } from '@yaks/platform/caller'
import { rewarding } from '@yaks/billing/referral-reward'
import { issuingInvoices } from '@yaks/billing/plan-invoice'
import { plans } from '../payments.ts'
import { carry, toOperator } from '../support-reply.ts'
import type { Env } from '../env.ts'
import { retired } from '@yaks/blob/retirement'
import { drawingIcons } from './app-icons.ts'
import { drawingSplashes } from './app-splash.ts'
import {
  type Retirement,
  retireOrphans,
} from '@yaks/connections/mcp-retirement'
import { letterRows } from '../mail.ts'
import { vaultOf } from '@yaks/connections/vault'
import { ctxOf, rebind } from '../connections.ts'
import { bindingEffects } from '@yaks/connections/effects'
import { ledgerOf } from '../visit.ts'
import { url } from '@yaks/platform/host'
import { joined, namedOf } from '@yaks/platform/owner-news'
import type { PushTicket } from '../operator-alerts.ts'

/** What the directory is born holding: a schedule for each sweep. */
export let schedules: Wake[] = [{
  entity: { eid: derivedEid('domain renewal sweep') },
  wake: { every: '@daily', note: 'Prepare annual domain renewals' },
  sweep: { kind: 'domains' },
}, {
  entity: { eid: derivedEid('domain zone sweep') },
  wake: {
    every: '@hourly',
    note: 'Finish connected domains and put away ones never switched',
  },
  sweep: { kind: 'domain_zones' },
}, {
  entity: { eid: derivedEid('live domain sweep') },
  wake: { every: '@weekly', note: 'Look at the domains that are live' },
  sweep: { kind: 'live_domains' },
}, {
  entity: { eid: 'yak-git' },
  wake: { every: GIT, note: 'Commit yaks.app deploys nothing has committed' },
  sweep: { kind: 'git' },
}, {
  entity: { eid: 'yak-kills' },
  wake: { every: KILLS, note: 'Report what the runtime killed for its limits' },
  sweep: { kind: 'kills' },
}, {
  entity: { eid: 'yak-meter' },
  wake: { every: '@hourly', note: 'Read yaks.app usage for this month' },
  sweep: { kind: 'meter' },
}, {
  entity: { eid: 'yak-refusals' },
  wake: {
    every: '@hourly',
    note: "Report the hour's tool refusals to Shep",
  },
  sweep: { kind: 'refusals' },
}, {
  entity: { eid: 'yak-replays' },
  wake: {
    every: '@daily',
    note: 'Forget page views recorded for replay 90 days ago',
  },
  sweep: { kind: 'replays' },
}, {
  // Trials of the Plus plan begun, paused, resumed and written about
  // (trial.ts, D-476): nothing until `TRIALS` says when they began.
  entity: { eid: 'yak-plan-trial' },
  wake: { every: '@hourly', note: 'Keep yaks.app trials of the Plus plan' },
  sweep: { kind: 'plan_trial' },
}, {
  entity: { eid: 'yak-trash' },
  wake: { every: TRASH, note: 'Collect expired yaks.app trash' },
  sweep: { kind: 'trash' },
}, {
  entity: { eid: derivedEid('git object collection') },
  wake: {
    every: '@daily',
    note: 'Remove the Git objects erased apps and spaces leave',
  },
  sweep: { kind: 'git_collect' },
}, {
  entity: { eid: ROW },
  wake: { every: WRAP, note: "Put this release's wrapper on app workers" },
  sweep: { kind: 'wrap' },
}]

/** The one-shot row that keeps a release's toolkit compiled (@yaks/release/effects
 * `keep_toolkit`), written at each release's start-up. */
export let toolkit = (now: number): Wake => ({
  entity: { eid: derivedEid('toolkit pass') },
  wake: {
    at: new Date(now).toISOString(),
    note: "Compile this release's toolkit packages before a deploy needs them",
  },
  sweep: { kind: 'toolkit' },
})

/** The directory's own decisions over its store's graph, as its door answers
 * them, for a handler that runs inside it. */
export let inStore = (at: Options['store']) =>
  directoryRows({
    query: async (q) =>
      (await at.graph.read(q) as Row[]).map((row) => ({
        ...row,
        policy: { revision: 0 },
      })),
    apply: async (entities) =>
      await at.graph.apply(entities, { trusted: true }),
  })

/** What this Worker does for the directory, by effect: loaded by the first of
 * them to run (./directory-effects.ts, which names each). */
export let owned = (at: Options['store']): Handlers => {
  let dir = () => inStore(at)
  let stores = at.env.STORE
  let threads: Pick<Meta, 'query' | 'apply'> = {
    query: async (q) => await at.graph.read(q as Taken),
    apply: async (rows) => await at.graph.apply(rows, { trusted: true }),
  }
  let support = (send: typeof carry): Handler =>
  async (
    { entity },
    _tx,
    _write,
    attempt,
  ) => {
    try {
      await send(
        at.env as Env,
        threads,
        entity.eid,
        dir(),
      )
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
      let env = at.env as Env
      let [
        { signedUp, signupOf },
        { step },
        { told },
        { hear },
        { cameSays },
      ] = await Promise
        .all([
          import('@yaks/visits/arrivals'),
          import('@yaks/visits/funnel-step'),
          import('@yaks/visits/ads'),
          import('../owner-news.ts'),
          import('@yaks/visits/funnel'),
        ])
      let store = ledgerOf(env)
      await signedUp(store, entity.eid, {
        url: url(env, '/'),
        count: (seen) => step(env, 'signup', undefined, seen),
        tell: (ad) => told(env, ad),
        hear: env.BUILDER
          ? (person) =>
            hear(env, [person], async (rows) => {
              let row = rows.get(person)!
              let came = await signupOf(store, row)
              return joined(person, namedOf(row), came && cameSays(came))
            }, { dir: dir() })
          : undefined,
      })
    },
    ...bindingEffects(async (eid, gone) => {
      let target = await dir().appAt(eid)
      if (!target || target.app.trashed) return
      let env = at.env as Env
      await rebind(
        env,
        target.space,
        target.app,
        gone,
        ctxOf(env, undefined, {
          read: (query) => at.graph.read(query as Taken),
          apply: (rows) => at.graph.apply(rows, { trusted: true }),
        }),
      )
    }),
    gmail_poll: async ({ entity }, tx, write) => {
      let [row] = await tx.get([entity.eid], ['gmail_mailbox', 'gmail_cursor'])
      let { pollMailbox } = await import('../gmail-mailbox.ts')
      let env = at.env as Env
      let connections = ctxOf(env, undefined, {
        read: (query) => at.graph.read(query as Taken),
        apply: (rows) => at.graph.apply(rows, { trusted: true }),
      })
      await pollMailbox(env, dir(), connections, row, write)
    },
    operator_funds: async ({ entity }) => {
      if (!at.env.BUILDER) return
      let { operatorReady } = await import('../build-door.ts')
      await operatorReady(at.env as Env, entity.eid, 'funds')
    },
    ...issuingInvoices(dir().at, async (space, { email, name, contact }) => {
      let { invoicePlan } = await import('../billing.ts')
      let env = at.env as Env
      await invoicePlan(
        env,
        dir(),
        space,
        await plans(env),
        { email, name },
        contact,
      )
    }),
    ...drawingIcons(at, dir()),
    ...drawingSplashes(at, dir()),
    ...stores
      ? {
        ...sampleEffects({
          current: dir().appAt,
          stage: async ({ app, space }, publisher) =>
            await sampled(at.env as Env, dir(), space, app, {
              ...vouched({ ...publisher, role: 'owner' }),
              ...await titling(dir(), publisher.person),
            }),
          clear: (store) => cleared(at.env as Env, store),
        }),
        [CLEAR_FACE_TEMPLATES]: async ({ entity }) => {
          let directory = dir()
          let space = await directory.at(entity.eid)
          if (!space) return
          let failures: Error[] = []
          let retryAfter = 0
          for (let app of await directory.apps(space)) {
            try {
              await appStore(stores, space, app, at.env).consume(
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
    delete_retired_files: retired,
    sweep_install: async () => {
      let now = Date.now()
      await seeded(at.graph, schedules, now)
      let [wrap] = await at.graph.read(line`.entity.eid=${ROW} ?wake`)
      await at.graph.apply([...forward(wrap, now), toolkit(now)])
    },
    collect_mcp_orphans: () => retireOrphans(at.graph),
    // A phone message Expo took, until its receipt is read (operator-alerts.ts
    // `receipted`): waited for, then let go.
    push_receipts: async ({ entity }, tx, write, attempt) => {
      let [row] = await tx.get([entity.eid], ['push_ticket'])
      let ticket = row?.push_ticket as PushTicket | undefined
      if (!ticket) return
      let { receipted } = await import('../operator-alerts.ts')
      let wait = await receipted(at.env as Env, dir(), ticket)
      if (wait) {
        if (!attempt?.defer) throw new Error('push_receipts waits only pooled')
        return await attempt.defer(wait, "Waiting for Expo's receipt")
      }
      await write([{ entity, $delete: true }])
    },
    erase_mcp_credentials: async ({ entity }, tx, write) => {
      let [row] = await tx.get([entity.eid], ['mcp_retirement'])
      let on = row?.mcp_retirement as Retirement | undefined
      if (!on) return
      await vaultOf(at.env).erase(on.secrets)
      await purgeEntities(at.graph, on.rows)
      await write([
        ...on.notices.flatMap((letter) => letterRows(letter, at.env)),
        { entity, tombstone: {} },
      ])
    },
    // Carried until every place it goes took it, as trash is (@yaks/directory/effects):
    // a reply nobody hears is the one thing a support thread is for.
    ...(at.env.BUILDER && at.env.WIRE
      ? {
        badge_referral_update: async ({ entity }, tx) => {
          let [row] = await tx.get([entity.eid], [
            'badge_referral',
            'rewarded',
          ]) as Row[]
          if (!row?.badge_referral || !row.rewarded) return
          let space = idOf(row.rewarded.space)
          let directory = dir()
          let [where, origin, { recordEvent }] = await Promise.all([
            directory.at(space),
            directory.appAt(idOf(row.badge_referral.app)),
            import('../build-door.ts'),
          ])
          if (!where || where.trashed) return
          let owners = await directory.owners(where)
          await Promise.all(owners.map((to) =>
            recordEvent(at.env as Env, space, {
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
          let { carryDirect } = await import('../chat.ts')
          await carryDirect(at.env as Env, at.graph, event.entity.eid)
        },
        chat_linked: async (event) => {
          let { linkedNow } = await import('../chat.ts')
          await linkedNow(at.env as Env, at.graph, event.entity.eid)
        },
        app_feedback: support(toOperator),
        support_reply: support(carry),
      } satisfies Handlers
      : {}),
    support_title: async ({ entity }, _tx, _write, attempt) => {
      let { entitle } = await import('../support-title.ts')
      await entitle(
        at.env as Env,
        threads,
        entity.eid,
        dir(),
        () => attempt?.last() ?? true,
      )
    },
    reward_referral: async (event) =>
      await rewarding(
        dir(),
        () => plans(at.env),
        event.entity.eid,
        new Date(at.env.CLOCK?.now() ?? Date.now()).toISOString(),
      ),
  }
}
