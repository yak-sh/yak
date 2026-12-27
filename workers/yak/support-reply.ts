// The platform's answer in a support thread (@yaks/feedback/support), carried to whoever
// filed it (D-152906), so nobody forwards an answer by hand. These words are
// for agents: no person is shown them, and nothing here posts to anyone's
// Updates. The person's Operator reads them and posts an Update in its own
// words if it judges its person needs to know.
//
// An answer Shep writes owes `support_reply`, a run yak-account
// takes (@yaks/directory/directory-vocab), so it is carried after the write
// commits and again until it is taken. Each place it goes keeps it once,
// under an id derived from the message, however often it is sent:
//
//   - a thread a connector agent filed (support.agent, support.recipient):
//     the person's Wire holds it for that agent alone, and its next tool
//     result carries it (@yaks/mcp/stream `Reply`), across reconnects;
//   - otherwise the person's Operator conversation in the space the thread
//     was said in, or their own space (directory.ts `own`): an outcome or a
//     question starts a turn there on the `support` channel, and any other
//     answer is a line it reads on its next turn. Neither is drawn to the
//     person (operator-draw.ts);
//   - for a thread the platform's owner opened and somebody outside the fleet
//     completed, a letter to Shep (@yaks/feedback/support `relayed`). An answer written
//     from the fleet's own account is Shep's already, so it is not mailed back
//     to him, and neither is one that leaves the thread open.
//
// A thread said signed out has nobody to carry it to.
import { type Row } from '@yaks/platform/directory-row'
import type { Space } from '@yaks/platform/directory-types'
import { line } from '@yaks/query'
import { type Message, noted, placed, type Thread } from '@yaks/feedback/thread'
import { placesOf } from '@yaks/directory/commit-place'
import { forApp, notice } from '@yaks/feedback/routing'
import { derivedEid } from '@yaks/graph/identity'
import { type Comp, token } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import type { Env } from './env.ts'
import { KERNEL, type Meta } from '@yaks/store/meta'
import { admin } from '@yaks/identity/admission'
import { directoryOf, ownOf, seatsLine } from './directory.ts'
import {
  answering,
  byFleet,
  link,
  owns,
  read,
  relayed,
} from '@yaks/feedback/support'
import type { Carried } from '@yaks/operator/operator-support'
import type { OperatorStore } from '@yaks/operator/operator-store'
import type { Operator } from './operator-lent.ts'

/**
 * What `eid` gives the thread's person to hear: a platform message (`m`), a
 * completion said with no message of its own (`{}`), or nothing. A
 * completion written with an answer is told by that answer.
 */
export let carrying = (t: Thread, eid: string): { m?: Message } | null => {
  if (!t.person) return null
  if (eid != t.eid) {
    let m = t.messages.find((m) => m.eid == eid && m.from == 'platform')
    return m ? { m } : null
  }
  let done = t.completed?.at
  if (!done) return null
  return t.messages.some((m) => m.from == 'platform' && (m.at ?? '') >= done)
    ? null
    : {}
}

/** What the Builder is handed as `eid` is carried. An outcome or a question
 * may need the person, so it starts a turn; anything else waits for one. */
export let carried = (
  t: Thread,
  eid: string,
  m: Message | undefined,
  env: Env,
): Carried => ({
  person: t.person!,
  session: t.session,
  answer: {
    eid,
    body: noted(t, m, link(env, t.eid)),
    turn: !!t.completed || /\?(\s|$)/.test(m?.words ?? ''),
    hearsay: forApp(t),
    by: m?.by ?? t.completed?.by ?? null,
    via: m?.via ?? null,
  },
})

let threadAt = async (store: Pick<Meta, 'query'>, eid: string) => {
  let [row] = await store.query(line`.entity.eid=${eid}&?comment`)
  let target = (row?.comment as Comp | undefined)?.target
  return await read(store, typeof target == 'string' ? target : eid)
}

let unanswered = (t: Thread, message: string, reply: string): boolean => {
  if (
    t.completed ||
    t.messages.some((m) =>
      m.from == 'platform' && (m.eid == reply || m.reply_to == message)
    )
  ) return false
  let after = message == t.eid
    ? t.messages
    : t.messages.slice(t.messages.findIndex((m) => m.eid == message) + 1)
  return after.find((m) => m.from == 'person' || !m.reply_to)?.from !=
    'platform'
}

/** Answer the visitor, and tell each owner's Operator, whose turn decides
 * whether that owner needs to know. One turn reads what visitors said within a
 * few minutes (`gather`), so a burst costs one. The words are a stranger's, so
 * the turn is steered (`heard`). */
export let toOperator = async (
  env: Env,
  store: Pick<Meta, 'query' | 'apply'>,
  eid: string,
  dir = directoryOf(env.STORE),
): Promise<void> => {
  let t = await threadAt(store, eid)
  let report = t && notice(t, eid, link(env, t.eid))
  if (!t || !report) return
  let [space, at, owners] = await Promise.all([
    dir.at(report.space),
    dir.appAt(report.app),
    dir.owners({ eid: report.space }),
  ])
  if (!space || space.trashed || !owners.length) return
  // A transfer must not deliver a visitor's earlier words to new owners.
  let here = at?.space.eid == report.space
  let slug = here ? at!.app.slug : report.app
  let reply = derivedEid(`app-feedback-answer|${eid}`)
  try {
    if (unanswered(t, eid, reply)) {
      let words = await firstAnswer(env, space, slug, t, eid)
      let current = words && await read(store, t.eid)
      if (words && current && unanswered(current, eid, reply)) {
        let rows = answering(t.eid, {
          words,
          reply_to: eid == t.eid ? null : eid,
        }, reply)
        await store.apply([
          ...rows.map((row) => ({ ...row, $actor: { by: space.eid } })),
          { entity: { eid: t.eid }, $was: { completed: { at: token(null) } } },
        ], KERNEL).catch((error) => {
          if (!(error instanceof Stale)) throw error
        })
      }
    }
  } finally {
    let { recordEvent } = await import('./build-door.ts')
    await Promise.all(owners.map((to) =>
      recordEvent(env, space.eid, {
        id: report.key,
        to,
        subject: `Visitor feedback on ${here ? `the app ${slug}` : 'an app'}`,
        words: report.words,
        about: report.app,
        needs: true,
        heard: true,
        gather: 'feedback',
      })
    ))
  }
}

/**
 * Carry what `eid`, a platform message or a completed thread, owes whoever
 * filed it. It throws when a place it goes did not take it, so the pool runs
 * it again.
 */
export let carry = async (
  env: Env,
  store: Pick<Meta, 'query' | 'apply'>,
  eid: string,
  dir = directoryOf(env.STORE),
): Promise<void> => {
  let found = await threadAt(store, eid)
  if (!found || !carrying(found, eid)) return
  let t = await placed(found, placesOf(env))
  let what = carrying(t, eid)!
  // The app Operator's instant first answer is read in the page's own chat.
  if (forApp(t) && what.m?.by == t.space) return
  let c = carried(t, eid, what.m, env)
  if (
    t.completed && !forApp(t) &&
    !await byFleet(dir, c.answer.by) &&
    await owns(
      t.person,
      await dir.emailAt(t.person!),
      () => admin({ dir, person: t.person! }),
    )
  ) {
    await store.apply(relayed(env, t, what.m, eid), KERNEL)
  }
  let connector = !t.page &&
    !!(t.recipient || t.agent && t.agent != 'operator')
  if (!connector) {
    let space = t.space && await dir.role({ eid: t.space }, c.person)
      ? t.space
      : await own(store, c.person)
    let filed = space ? await deliver(env, space, c) : null
    if (filed || t.page) return
  }
  let { owe } = await import('@yaks/connector/person-wire')
  await owe(env, c.person, {
    agent: t.recipient ?? t.agent ?? '',
    id: eid,
    line: c.answer.body,
  })
}

// The person's own space (directory.ts `own`), where a thread said in no
// space tells them, or null for someone with none: never one it mints.
let own = async (store: Pick<Meta, 'query'>, person: string) =>
  ownOf(await store.query(seatsLine(person)) as Row[], person)?.eid ?? null

/** Hand a space's Builder what it keeps for a person, answering the Operator
 * conversation the feedback was filed in, or null when it was filed
 * elsewhere. */
let deliver = async (env: Env, space: string, c: Carried) => {
  let { kernelOf } = await import('./build-door.ts')
  let r = await kernelOf(env, space)('/operator/support', c)
  if (!r.ok) {
    await r.body?.cancel()
    throw new Error(`the Builder did not take the reply (${r.status})`)
  }
  return (await r.json() as { session: string | null }).session
}

/** The Builder's half (@yaks/operator/operator-support), lent this Worker's
 * directory and channels. */
export let heard = async (
  env: Env,
  store: OperatorStore,
  c: Carried,
  space: string,
  work: () => Promise<Pick<Operator, 'store' | 'listening'>>,
): Promise<{ session: string | null }> => {
  let [{ heard }, { ANSWERED }, { hear }] = await Promise.all([
    import('@yaks/operator/operator-support'),
    import('@yaks/operator/operator-framings'),
    import('./channels-host.ts'),
  ])
  return heard(
    {
      at: (eid) => directoryOf(env.STORE).at(eid),
      answered: ANSWERED,
      hear: async (at, request, words, item) =>
        await hear(await work(), env, at, request, words, item),
    },
    store,
    c,
    space,
  )
}

export let firstAnswer = async (
  env: Env,
  space: Space,
  app: string,
  thread: Thread,
  message: string,
): Promise<string | undefined> => {
  let [
    { firstAnswer: answer },
    { operatorProviders },
    { accounted },
    { operatorChoice },
    { keyed },
    { platform, served },
  ] = await Promise.all([
    import('@yaks/operator/app-feedback'),
    import('./config.ts'),
    import('./meter.ts'),
    import('./operator-lent.ts'),
    import('./platform-keys.ts'),
    import('./providers.ts'),
  ])
  return answer(
    async (thread) => {
      env = await keyed(env)
      let { provider, name } = operatorChoice(env)
      let model = served(env, () => platform(env), operatorProviders)[provider]
      let ask = accounted(
        env,
        () => Promise.resolve(space),
        model,
        undefined,
        () =>
          Promise.resolve({
            visitor: thread.person ?? thread.eid,
            person: thread.person ?? undefined,
          }),
        provider,
      )
      return { ask, name }
    },
    app,
    thread,
    message,
  )
}
