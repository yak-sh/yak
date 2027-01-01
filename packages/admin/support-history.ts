// What a support answer's writer reads first, in one review with one mark: the
// thread, then what its reader was already sent. The answer to a thread an
// agent opened goes to that agent, so its history is what support told the same
// space (`earlier`, from the hosted door). A person's own thread is answered to
// them, so theirs is everything they were sent lately, on every channel. A busy
// person's week is long, so a message is a line unless it is among the few
// closest to the thread's subject.
import type { Comp, Graph } from '@yaks/graph'
import type { Host } from '@yaks/host'
import { human, short } from '@yaks/id'
import { type History, reviewing, seal, told } from '@yaks/mail/sent'
import { correspondence } from '@yaks/mail/sent-local'
import type { SupportThread } from './api.ts'

/** A message sent earlier: the line it is listed by, its title and words. */
export type Sent = { line: string; title: string; words: string }

// Words that say nothing of a subject, among those of four letters or more.
let COMMON = new Set(
  ('about after again also been before being could does doing from have here ' +
    'into just like more only other over please should some than thank that ' +
    'their them then there these they thing this those very want were what ' +
    'when where which will with would your yaks')
    .split(' ').map((w) => w.replace(/s$/, '')),
)

// What a message is about shows in its title and how it begins.
let terms = (title: string, words: string): Set<string> =>
  new Set(
    (`${title} ${words.slice(0, 300)}`.toLowerCase()
      .match(/[\p{L}\p{N}]{4,}/gu) ?? [])
      .map((w) => w.replace(/s$/, ''))
      .filter((w) => !COMMON.has(w)),
  )

// How many messages one review shows whole.
let WHOLE = 5

/** Each message as its line, and the few closest to the thread's subject
 * whole: those that name the thread or share the most words of its subject, two
 * at least. A word many of the messages use, such as the reader's name, marks
 * none of them. */
export let listing = (
  sent: Sent[],
  t: Pick<SupportThread, 'eid' | 'title' | 'words'>,
): string => {
  let each = sent.map((m) => terms(m.title, m.words))
  let usual = (w: string) =>
    each.length > 3 && each.filter((s) => s.has(w)).length > each.length / 4
  let subject = [...terms(t.title, t.words ?? '')].filter((w) => !usual(w))
  let near = sent.map((m, i) => ({
    i,
    n: m.words.includes(t.eid.slice(0, 8))
      ? Infinity
      : subject.filter((w) => each[i].has(w)).length,
  })).filter(({ n }) => n > 1)
    .sort((a, b) => b.n - a.n || b.i - a.i)
  let whole = new Set(near.slice(0, WHOLE).map(({ i }) => i))
  return sent.map((m, i) => whole.has(i) ? `\n${m.line}\n${m.words}\n` : m.line)
    .join('\n').trim()
}

let clip = (s: string) => s.length > 120 ? `${s.slice(0, 120)}…` : s

// A person's letters, texts and alerts, as `told` says each of them.
let messages = (history: History, graph: Pick<Graph, 'vocab'>): Sent[] => {
  let own = human(graph.vocab)
  return history.rows.map((b) => {
    let at = history.kept?.get(b.entity.eid)
    let [head, ...rest] = told(
      { rows: [b], reach: history.reach },
      (b) => at ? `${short(b.entity.eid)} in ${at}` : own(b),
    ).split('\n')
    let title = String((b.doc as Comp | undefined)?.title ?? '')
    let words = rest.join('\n')
    return {
      line: title ? head : `${head} · ${clip(rest[0] ?? '')}`,
      title,
      words,
    }
  })
}

// A thread can hold many answers, so each is one line, by its latest answer.
let answers = (earlier: NonNullable<SupportThread['earlier']>): Sent[] => {
  let by = Map.groupBy(earlier, (m) => m.thread)
  return [...by.values()].map((said) => ({
    last: said.at(-1)!,
    n: said.length,
  }))
    .sort((a, b) => a.last.at.localeCompare(b.last.at))
    .map(({ last, n }) => ({
      line: [
        last.at.slice(0, 16).replace('T', ' '),
        `support thread ${short(last.thread)}`,
        last.title,
        ...n > 1 ? [`latest of ${n} answers`] : [],
      ].join(' · '),
      title: last.title,
      words: last.words,
    }))
}

/** The review a support answer waits on, until its writer passes back the mark
 * the review gave; then the mark the hosted door checks the thread by. */
export let supportReview = async (
  host: Pick<Host, 'correspondence'>,
  graph: Graph,
  t: SupportThread,
  draft: string,
  mark?: string,
): Promise<{ review?: string; threadMark?: string }> => {
  let history = t.earlier ? null : await correspondence(
    graph,
    [t.who?.email ?? '', t.who?.phone ?? ''],
    host,
  )
  let rows = history?.rows ??
    t.earlier!.map(({ eid }) => ({ entity: { eid } }))
  let threadMark = t.seen ?? undefined
  let all = {
    rows: [...rows, ...threadMark ? [{ entity: { eid: threadMark } }] : []],
  }
  if (!all.rows.length || mark == seal(all)) return { threadMark }
  let sent = history ? messages(history, graph) : answers(t.earlier!)
  return {
    review: reviewing(
      all,
      'this support thread, then what its reader was already sent',
      [
        t.text,
        ...sent.length
          ? [
            history
              ? '## What this person was sent lately, with their replies, oldest first'
              : '## What support told this space in other threads in the last week, oldest first',
            listing(sent, t),
            history
              ? "Open any other with `graph_show(ids: ['<id>'])`, or, for one " +
                "in a space, `admin_query(where: '<space>', operator: true, " +
                "filters: ['<id>'])`."
              : "Open any other with `admin_support(thread: '<id>')`.",
          ]
          : [],
      ].join('\n\n'),
      draft,
    ),
  }
}
