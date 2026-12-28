// The directory's own work (@yaks/directory/work) over this Worker's stores,
// Operators, mail and payments: loaded by the first of its effects to run
// (./directory-effects.ts).
import { directoryWork, inStore } from '@yaks/directory/work'
import type { Handlers } from '@yaks/effects'
import type { Env } from '../env.ts'
import { appStore } from '../directory.ts'
import { connectionWork } from '../connection-work.ts'
import { plans } from '../payments.ts'
import { cleared, sampled } from '../sample.ts'
import { carry, toOperator } from '../support-reply.ts'
import { ledgerOf } from '../visit.ts'
import { drawingArtwork } from './app-icons.ts'
import type { Options } from './store.ts'

export let owned = (at: Options['store']): Handlers => {
  let env = at.env as Env
  let { STORE, BUILDER, WIRE } = env
  let dir = () => inStore(at.graph)
  return directoryWork({
    graph: at.graph,
    now: () => env.CLOCK?.now() ?? Date.now(),
    signUps: {
      env,
      ledger: ledgerOf(env),
      news: BUILDER && (async (person, of) => {
        let { hear } = await import('../owner-news.ts')
        await hear(env, [person], (rows) => of(rows.get(person)!), {
          dir: dir(),
        })
      }),
    },
    stores: STORE && {
      store: (space, app) => appStore(STORE, space, app, env),
      connections: connectionWork(env),
      sampled: (space, app, headers) =>
        sampled(env, dir(), space, app, headers),
      cleared: (store) => cleared(env, store),
    },
    operators: BUILDER && {
      funded: async (space) =>
        (await import('../build-door.ts')).operatorReady(env, space, 'funds'),
      recordEvent: async (space, event) =>
        (await import('../build-door.ts')).recordEvent(env, space, event),
      carries: WIRE && {
        direct: async (eid) =>
          (await import('../chat.ts')).carryDirect(env, at.graph, eid),
        linked: async (eid) =>
          (await import('../chat.ts')).linkedNow(env, at.graph, eid),
        feedback: (...asked) => toOperator(env, ...asked),
        reply: (...asked) => carry(env, ...asked),
      },
    },
    artwork: drawingArtwork(at, dir()),
    invoice: async (space, { email, name, contact }) => {
      let { invoicePlan } = await import('../billing.ts')
      await invoicePlan(
        env,
        dir(),
        space,
        await plans(env),
        { email, name },
        contact,
      )
    },
    plans: () => plans(env),
    receipted: async (ticket) =>
      (await import('../operator-alerts.ts')).receipted(env, dir(), ticket),
    remindGallery: async (directory) =>
      (await import('@yaks/gallery/review-reminders')).remind({
        env,
        directory,
        written: async (eids) =>
          new Set((await at.graph.get(eids)).map((row) => row.entity.eid)),
        apply: async (rows) => await at.graph.apply(rows, { trusted: true }),
        now: env.CLOCK?.now() ?? Date.now(),
      }),
    entitle: async (...asked) =>
      (await import('../support-title.ts')).entitle(env, ...asked),
  })
}
