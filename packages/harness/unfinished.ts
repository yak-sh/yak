// Recover a native reply that left its claim open. A recovery input is durable
// and belongs to one claim. A session that has called a tool since its last
// reminder is asked again: up to REMINDERS times for any call, and after that
// for each stretch of STRETCH calls. Otherwise keep its reply on the task and
// release the claim in one write.

import type { Bundle, Comp, Graph } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { derivedEid } from '@yaks/graph/identity'
import { token } from '@yaks/graph/sha256'
import type { Host } from '@yaks/host'
import { human } from '@yaks/id'
import { line, sub } from '@yaks/query'
import {
  atRest,
  awaited,
  currentStatus,
  openOf,
  quietSince,
  reach,
  saidOf,
  steered,
  tailOf,
  workingChildren,
} from '@yaks/session'
import { PASS, passes } from '@yaks/session/turn'

let comp = (b: Bundle | undefined, name: string): Comp | undefined =>
  b?.[name] as Comp | undefined

let deferred = (task: Bundle): boolean => !!(task.blocked || task.snoozed)

type Report = Host['report']

let lastCall = async (
  g: Graph,
  session: string,
): Promise<Bundle | undefined> =>
  (await g.read(
    line`.entry.session=${session}&.call&.order=-entry.seq&.limit=1&.fields=created.at`,
  ))[0]

// A comment-started session keeps its claim once it has answered the comment.
// It is asked to say it picked the comment up before it works (@yaks/session
// start.ts), so a comment with calls after it is not yet the answer.
// Heal's follower owns the continuation of its fixer unless muted or stopped.
let candidates = async (g: Graph, session: string): Promise<Bundle[]> => {
  if (!g.vocab.comp('task') || !g.vocab.comp('native')) return []
  let [native] = await g.read(
    line`.entity.eid=${session}&.native&!session.ended&.fields=entity.eid,session.source`,
  )
  if (!native) return []
  let snooze = g.vocab.comp('snoozed') ? ['snoozed.until'] : []
  let tasks = await g.read(
    line`.task&.claim.session=${session}&!completed&!cancelled&.fields=${[
      'entity',
      'doc.title',
      'claim.at',
      'blocked',
      ...snooze,
    ]}`,
  )
  if (!tasks.length || (await awaited(g, session)).has(session)) return []
  let source = comp(native, 'session')?.source
  let [asked] = source ? await g.get([String(source)], ['comment']) : []
  let answering = comp(asked, 'comment')?.target
  let [fixer] = g.vocab.comp('fixer')
    ? await g.get([session], ['fixer', 'stop', 'exit'])
    : []
  let bug = comp(fixer, 'fixer')?.bug
  let open = []
  for (let task of tasks) {
    let id = task.entity.eid
    if (id == answering) {
      let [answer] = await g.read(
        line`.comment.target=${id}&.created.via=${session}&.order=-created.at&.limit=1&.fields=created.at`,
      )
      let worked = await lastCall(g, session)
      let at = (b: Bundle) => String(comp(b, 'created')?.at)
      if (answer && (!worked || at(answer) >= at(worked))) continue
    }
    if (bug && !fixer?.stop && !fixer?.exit) {
      let [muted] = await g.read(
        line`.entity.eid=${id}&.filed.project.nofix&.fields=entity.eid`,
      )
      let [owned] = await g.read(
        line`.about&.edge.from=${id}&.edge.to=${
          String(bug)
        }&.fields=entity.eid&.limit=1`,
      )
      if (!muted && (owned || id == bug)) continue
    }
    let [waiting] = await g.read(
      line`(.requires|.contains)&.edge.from=${id}&.edge.to.task&!edge.to.completed&!edge.to.cancelled&.fields=entity.eid&.limit=1`,
    )
    if (!waiting && (!deferred(task) || await atRest(g, session, id))) {
      open.push(task)
    }
  }
  return open
}

let guard = (g: Graph, session: string, task: Bundle): Bundle => ({
  entity: task.entity,
  $was: {
    claim: { session: token(session), at: token(comp(task, 'claim')?.at) },
    completed: { at: token(null) },
    cancelled: { at: token(null) },
    blocked: { since: token(comp(task, 'blocked')?.since) },
    ...g.vocab.comp('snoozed')
      ? { snoozed: { until: token(comp(task, 'snoozed')?.until) } }
      : {},
  },
})

// A session that answers every reminder with a call or two that changes nothing
// is handed back after REMINDERS. Work can take hours and pause any number of
// times, so past that a reminder is owed for STRETCH calls since the last one.
let REMINDERS = 5
let STRETCH = 10

let recovery = (session: string, task: Bundle, nth: number) =>
  derivedEid(
    `native-recovery|${session}|${task.entity.eid}|${comp(task, 'claim')?.at}${
      nth ? `|${nth}` : ''
    }`,
  )

// The next reminder this claim is owed, or none once the session has done too
// little since the last one.
let owing = async (
  g: Graph,
  session: string,
  task: Bundle,
): Promise<string | undefined> => {
  let last = 0
  for (let nth = 0;; nth++) {
    let eid = recovery(session, task, nth)
    let [sent] = await g.get([eid], ['entry'])
    if (sent?.entry) {
      last = Math.max(last, Number(comp(sent, 'entry')?.seq))
      continue
    }
    if (!nth) return eid
    let due = nth < REMINDERS ? 1 : STRETCH
    let calls = await g.read(
      line`.entry.session=${session}&.call&.entry.seq>${last}&.limit=${due}&.fields=entity.eid`,
    )
    return calls.length < due ? undefined : eid
  }
}

let reminder = (
  g: Graph,
  session: string,
  task: Bundle,
  eid: string,
  heard: boolean,
): Bundle => ({
  entity: { eid },
  entry: { session },
  system: {},
  ...heard ? { heard: {} } : {},
  $was: { entry: { session: token(null) } },
  content: {
    body:
      `You still hold ${
        human(g.vocab)(task)
      }. If its requested work is complete, mark it done by setting its completed component to {}; task.status is computed and can't be set. ` +
      'Otherwise take the next concrete step toward finishing it. If progress depends on ' +
      'something you cannot obtain or decide, record the specific blocker on the task ' +
      'or link the task it is waiting on. If you are stopping without a blocker, say ' +
      'what is left on the task and release its claim by setting its claim component ' +
      'to null. Your last reply stands as your report: once the task is closed, answer ' +
      `${PASS} alone to leave it so. Any other reply replaces it.`,
  },
})

let handBack = async (
  g: Graph,
  report: Report,
  session: string,
  task: Bundle,
  reply: Bundle,
  tail: number,
) => {
  let id = task.entity.eid
  let ask = String(comp(reply, 'output')?.source ?? reply.entity.eid)
  let eid = derivedEid(`native-unfinished|${session}|${id}|${ask}`)
  let [owner] = await g.get([session], ['filed', 'session', 'spawned', 'fork'])
  // A helper's report is kept on the task it was started on (@yaks/session
  // `kept`), so its reply is not quoted there a second time.
  let reports = owner?.spawned && !owner.fork &&
    comp(owner, 'session')?.task == id
  let by = comp(owner, 'filed')?.project ?? comp(owner, 'session')?.persona ??
    comp(reply, 'created')?.by
  let said = String(comp(reply, 'content')?.body ?? '')
  let body = passes(said)
    ? String(comp(await saidOf(g, session), 'content')?.body ?? '')
    : said
  let applied = await g.apply([
    { ...guard(g, session, task), claim: null },
    ...reports ? [] : [{
      entity: { eid: derivedEid(`native-handoff|${eid}`) },
      comment: { target: id },
      doc: {
        body:
          `The harness released this claim after the session ended with the task open. See session ${session}, reply ${reply.entity.eid}.` +
          (body
            ? '\n\n' + body.split('\n').map((s) => `> ${s}`).join('\n')
            : ''),
      },
      $actor: { ...by ? { by: String(by) } : {}, via: session },
    }],
  ], {
    trusted: true,
    below: quietSince(session, tail),
  })
  // A block or snooze is a handoff, not an unfinished-session defect.
  if (!applied.length || deferred(task)) return
  await report?.(
    new Error(
      `Native session settled with unfinished claimed work: ${
        String(comp(task, 'doc')?.title ?? id)
      }`,
    ),
    {
      eid,
      during: { session, entity: id },
      tags: { step: ask, condition: 'settled-unfinished' },
    },
  )
}

/** Ask about each open claim when the session ends with it, and hand it back
 * once a reminder brings no more work. Pending tool results and working
 * children or a scheduled wake can resume the session. Blocked or snoozed work
 * needs no reminder: hand back the claim if nothing is due to resume it. */
export let recoverSettled = (g: Graph, report?: Report) => {
  let recover = async (session: string): Promise<boolean> => {
    let tail = await tailOf(g, session)
    let tasks = await candidates(g, session)
    if (!tasks.length) return false
    if (
      await workingChildren(g, session, true) ||
      (await openOf(g, session)).length
    ) return false
    let [reply] = await g.read(
      line`.entry.session=${session}&.output&.content&!result&!reasoning&!notice${
        // Only a graph that imports command lines' transcripts has `lines`.
        sub(
          g.vocab.comp('lines') ? line`&!lines` : line``,
        )}&.order=-entry.seq&.limit=1&.fields=entity.eid,output.source,content.body,created.by`,
    )
    if (!reply || await currentStatus(g, session) != 'settled') return false
    let owed: [Bundle, string][] = []
    let used: Bundle[] = []
    for (let task of tasks) {
      let eid = !deferred(task) && await owing(g, session, task)
      if (eid) owed.push([task, eid])
      else used.push(task)
    }
    try {
      if (owed.length) {
        let heard = steered(await reach(g, session, { call: true }), undefined)
        if (await currentStatus(g, session) != 'settled') return true
        let applied = await g.apply(
          owed.flatMap(([task, eid]) => [
            guard(g, session, task),
            reminder(g, session, task, eid, heard),
          ]),
          {
            trusted: true,
            // A stop or new input arriving during these reads must not be
            // overtaken by a recovery input, which would resume the session.
            below: quietSince(session, tail),
          },
        )
        return applied.length > 0 ||
          await currentStatus(g, session) != 'settled' ||
          await recover(session)
      }
      for (let task of used) {
        await handBack(g, report, session, task, reply, tail)
      }
    } catch (error) {
      if (!(error instanceof Stale)) throw error
      return await currentStatus(g, session) != 'settled' ||
        await recover(session)
    }
    return false
  }
  return recover
}
