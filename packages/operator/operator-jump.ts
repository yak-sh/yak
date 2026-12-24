// Search each part of the space's work in its own ranked window. A long
// conversation must not push a matching task or a conversation title out.
import { split } from '@yaks/fts/term'
import { prepare } from '@yaks/fts/terms'
import type { Bundle, Graph } from '@yaks/graph'
import { snippet, titleOf } from '@yaks/graph/hit'
import { minted } from '@yaks/graph/identity'
import { HUMAN } from '@yaks/id'
import type { Level } from '@yaks/member'
import { and, eq, limit, line, parse, type Query, sub, text } from '@yaks/query'
import type { Destination } from '@yaks/ux/jump'
import type { Space } from '@yaks/platform/directory-types'
import { opensItem } from './operator-tasks.ts'
import { inChat, seenBy } from './operator-access.ts'
import {
  atMessage,
  MESSAGE_FIELDS,
  MESSAGES,
  saved,
} from './operator-messages.ts'
import type { Store } from './operator-root.ts'
import { admits, chatPath, taskEntityPath } from '@yaks/platform/routes'
import { taskItem, taskPart, taskWord } from '@yaks/task/rows'

type Reader = { person: string; role: Level | null }
type Place = Pick<Space, 'slug' | 'title' | 'eid' | 'trashed'>
type Terms = ReturnType<typeof matching>

let work = parse(
  '(.task|.goal|.decision|.memory|.comment)&.fields=task,goal,decision,memory,comment,filed.assignee,doc.title,doc.body,created.by,prompt,notice,entry',
)
// Not `.session`, which would match words said in one too, hidden prompts
// among them: what was said is searched as `messages`. These are the two
// ways a conversation has an owner.
let conversations = parse(
  '(.works_for|.operator_session|.spawned)&.doc.title&.fields=doc.title',
)
let messages = parse(
  line`.entry&.content&${sub(MESSAGES)}&${
    sub(MESSAGE_FIELDS)
  },entry.session.doc.title`,
)

// The query is a person's words or an entity id. None of the text they
// type is parsed as a graph filter.
let matching = (g: Graph, q: string) => {
  let words = split(q)
  let { rank } = prepare(q)
  let clauses = HUMAN.test(q) || minted(q)
    ? [eq('entity.eid', q)]
    : words.map(text)
  return {
    words,
    find: (which: Query) =>
      g.read(and(...which.clauses, ...clauses, limit(12))),
    // The index already required every word. Score the complete text before
    // an excerpt loses some of them or the phrase that made it rank first.
    rank: (...fields: (string | undefined)[]) =>
      words.length > 1 ? Math.min(1, rank(...fields)) : undefined,
  }
}

let workAt = async (
  store: Store,
  slug: string,
  who: Reader,
  row: Bundle,
  terms: Terms,
) => {
  let item = taskItem(row, who.person)
  if (!item || !minted(item.eid) || !await opensItem(store, who, row)) return []
  let body = taskWord(taskPart(row, 'doc')?.body) ||
    taskWord(taskPart(row, 'decision')?.question)
  return [{
    title: item.title,
    subtitle: body && body != item.title
      ? snippet(body, terms.words, { before: 10 })
      : undefined,
    rank: terms.rank(item.title, body),
    href: taskEntityPath(slug, item.eid),
    group: item.kind[0].toUpperCase() + item.kind.slice(1),
  }]
}

let chatsAt = async (
  store: Store,
  space: Place,
  person: string,
  terms: Terms,
  titles: Bundle[],
  lines: Bundle[],
) => {
  // The message projection brings its session's title in the same read.
  // When both match, go straight to the line that supplied the excerpt.
  let names = new Map(
    [...titles, ...lines.filter((r) => r.doc)].map((
      r,
    ) => [r.entity.eid, titleOf(r)]),
  )
  let passages = lines.filter((r) => r.entry).map(saved).filter((r) => r.text)
  let matched = new Set(passages.map((r) => r.session))
  let found = [
    ...titles.filter((r) => !matched.has(r.entity.eid)).map((r) => ({
      session: r.entity.eid,
      subtitle: undefined,
      rank: terms.rank(titleOf(r)),
      at: '',
    })),
    ...passages.map(({ session, text, id, seq }) => ({
      session,
      subtitle: snippet(text, terms.words, { before: 10 }),
      rank: terms.rank(text),
      at: atMessage(id, seq),
    })),
  ]
  let sessions = new Set(found.map((hit) => hit.session))
  let visible = new Set(
    await Promise.all([...sessions].map(async (session) =>
      minted(session) &&
        await inChat(store, session, { person, space: space.eid })
        ? session
        : null
    )),
  )
  return found.filter((hit) => visible.has(hit.session)).map((
    { session, subtitle, at, rank },
  ) => ({
    title: names.get(session) || 'Conversation',
    subtitle,
    rank,
    href: chatPath(space.slug, session) + at,
    group: 'Conversation',
  }))
}

/** Site search results in one space's Operator store. Match under the
 * reader's graph visibility and apply the destination's own access rules
 * before sending a title or excerpt out. */
export let operatorJump = async (
  store: Store,
  space: Place,
  who: Reader,
  query: string,
): Promise<Destination[]> => {
  let q = query.trim()
  let reading = { reading: true, trashed: !!space.trashed }
  if (!q || admits('tasks', who.role, reading) != 'page') return []
  let terms = matching(seenBy(store, { person: who.person, member: true }), q)
  let chat = admits('operator', who.role, reading) == 'page'
  let [items, titles, lines] = await Promise.all([
    terms.find(work),
    chat ? terms.find(conversations) : [],
    chat ? terms.find(messages) : [],
  ])
  let { slug } = space
  let [results, links] = await Promise.all([
    Promise.all(items.map((row) => workAt(store, slug, who, row, terms))),
    chatsAt(store, space, who.person, terms, titles, lines),
  ])
  return [...results.flat(), ...links].map((row) => ({
    ...row,
    fullText: true,
    subtitle: row.subtitle ?? (space.title || slug),
  }))
}
