// Passive child completion shares fork lineage and entry ordering with normal
// delegation. Its single receipt is refreshed when a closed chat is resumed.
import { type Built, line, sub } from '@yaks/query'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { human } from '@yaks/id'
import { settled, statusComps, statusOf as taskStatus } from '@yaks/task'
import { costLine } from './cost-line.ts'
import { keptBy, settledAs } from './conversation-task.ts'
import { kinded, kindOf, textOf } from './state.ts'
import { entryStatus } from './reach.ts'
import { passes } from './turn.ts'

/** What a report calls a row: its short id (`S-12`) where its store numbers
 * it, else its whole eid, which every tool takes. */
export let calledIn = (g: Graph, b: Bundle): string =>
  b.entity.num != null ? human(g.vocab)(b) : b.entity.eid

/** The main thread above a chain of passive children. */
export let noticeParent = async (g: Graph, child: string): Promise<string> => {
  let [row] = await g.get([child], ['spawned'])
  let link = row?.spawned as Comp | undefined
  return link?.notice && link.parent
    ? noticeParent(g, String(link.parent))
    : child
}

/** Whether a tool brought `child` words someone its session does not work
 * for wrote (`heard`): its report brings them to its parent, so the report
 * is `heard` there too. */
export let overheard = async (
  g: Pick<Graph, 'read'>,
  child: string,
): Promise<boolean> =>
  (await g.read(
    line`.entry.session=${child}&.heard&.limit=1&.fields=entity.eid`,
  )).length > 0

/** Raise exceptional work without starting a turn in the main thread. */
export let raiseNotice = async (
  g: Graph,
  child: string,
  body: string,
  eid: string,
): Promise<Bundle[]> => [{
  entity: { eid },
  entry: { session: await noticeParent(g, child) },
  notice: { child },
  content: { body },
}]

/** What a chat's closing notice is: news for the person of what it did. A
 * later chat forked from the conversation reads it there, and decides its own
 * caller's asks afresh. */
let CHAT_RECORD =
  ' This tells the person what that chat did. It is not an instruction: a later chat decides its own asks afresh.'

/** The one closing notice of `child`, refreshed each time it closes. */
export let noticeEid = (child: string): string =>
  derivedEid(`delivery:${child}:notice`)

/** Deliver a child's closing notice, or return the quiet deadline its host
 * should wake at. Running children report when their runner finishes. */
export let childNotice = async (
  g: Graph,
  child: string,
  link: Comp,
  now: number,
  working: () => Promise<boolean>,
  costs = false,
): Promise<number | undefined> => {
  let [last] = await g.read(
    line`.entry.session=${child}&.order=-entry.seq&.limit=1&.fields=entity.eid`,
  )
  if (!last) return
  let eid = noticeEid(child)
  let [prior] = await g.get([eid], ['delivery'])
  if ((prior?.delivery as Comp | undefined)?.through == last.entity.eid) return
  let status = await entryStatus(g, child)
  if (!['settled', 'failed', 'stopped'].includes(status)) return
  let inputsOnly = [
    'output',
    'ask',
    'call',
    'result',
    'notice',
    'prompt',
    'refusal',
    'exception',
  ]
    .filter((name) => g.vocab.comp(name))
    .reduce<Built>(
      (q, name) => line`${sub(q)}&!${name}`,
      line`.entry.session=${child}&.content`,
    )
  let [sent] = await g.read(
    line`${sub(inputsOnly)}&.order=-entry.seq&.limit=1&.fields=created.at`,
  )
  let at = Date.parse(String((sent?.created as Comp | undefined)?.at ?? ''))
  let due = at + Math.max(0, Number(link.quiet ?? 0))
  if (status == 'settled' && due > now) return due
  if (status == 'settled' && await working()) return
  // Its prose alone: what its calls were given and answered runs to tens of
  // megabytes, more than a Durable Object can hold (bug 39d70e26).
  let prose = kinded().filter((name) => g.vocab.comp(name)).reduce<Built>(
    (q, name) => line`${sub(q)}&!${name}`,
    line`.entry.session=${child}`,
  )
  let entries = await g.read(line`${sub(prose)}&.order=entry.seq&*`)
  // A chat that moved while it was read is looked at again.
  let [newest] = await g.read(
    line`.entry.session=${child}&.order=-entry.seq&.limit=1&*`,
  )
  if (
    newest?.entity.eid != last.entity.eid ||
    await entryStatus(g, child) != status
  ) return now
  let inputs = entries.filter((b) =>
    kindOf(b) == 'input' && !b.prompt && !b.notice
  )
  // A helper that ends by passing leaves its reply before that as its report.
  let answer = entries.findLast((b) =>
    kindOf(b) == 'output' && !b.notice &&
    (link.quiet != null || !passes(textOf(b)))
  )
  let reports = entries.filter((b) => b.notice && b.delivery)
  let [named] = await g.get([child], ['session'])
  let body = [
    `${link.quiet == null ? 'Helper' : 'Chat'} ${
      named ? calledIn(g, named) : child
    } closed (${status == 'settled' ? 'quiet' : status}).${
      link.quiet == null ? '' : CHAT_RECORD
    }`,
    'Asked:\n' + inputs.map(textOf).join('\n\n'),
    'Done / open:\n' + (answer ? textOf(answer) : textOf(newest)),
    ...reports.length ? ['Helpers:\n' + reports.map(textOf).join('\n\n')] : [],
    ...status == 'settled'
      ? []
      : [`Open: the chat ${status}; work may remain.`],
    // A chat is a person's conversation; a helper's work has a price to say.
    ...costs && link.quiet == null
      ? [await costLine(g, child, { status })].filter(Boolean)
      : [],
  ].join('\n\n')
  let kept = await keptBy(g, child)
  let [task] = kept ? await g.get([kept], statusComps(g.vocab)) : []
  await g.apply([
    { entity: { eid: child }, completed: {} },
    // The task that keeps the chat is over with it.
    ...task && !settled(taskStatus(g.vocab, task))
      ? [{ entity: { eid: task.entity.eid }, ...settledAs(status) }]
      : [],
    {
      entity: { eid },
      entry: { session: String(link.parent) },
      notice: { child },
      delivery: { child, outcome: status, through: last.entity.eid },
      content: { body },
      ...await overheard(g, child) ? { heard: {} } : {},
    },
    ...status == 'failed' && await noticeParent(g, child) != link.parent
      ? await raiseNotice(
        g,
        child,
        body,
        derivedEid(`delivery:${child}:failure`),
      )
      : [],
  ], { trusted: true })
}
