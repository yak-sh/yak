// Search each part of the space's work in its own ranked window. A long
// conversation must not push a matching task or a conversation title out.
import type { Bundle, Graph } from '@yaks/graph'
import { minted } from '@yaks/graph/identity'
import { HUMAN } from '@yaks/id'
import type { Level } from '@yaks/member'
import { and, eq, limit, line, parse, type Query, sub, text } from '@yaks/query'
import type { Destination } from '@yaks/ux/jump'
import type { Space } from './directory-types.ts'
import { opensItem } from './operator-tasks.ts'
import { inChat, seenBy } from './operator-access.ts'
import {
  atMessage,
  excerpt,
  MESSAGE_FIELDS,
  MESSAGES,
  saved,
} from './operator-messages.ts'
import type { Store } from './operator-root.ts'
import { admits, chatPath, taskEntityPath } from './routes.ts'
import { taskItem, taskPart } from './task-rows.ts'

type Reader = { person: string; role: Level | null }
type Place = Pick<Space, 'slug' | 'eid' | 'trashed'>

let work = parse(
  '(.task|.goal|.decision|.memory|.comment)&.fields=task,goal,decision,memory,comment,filed.assignee,doc.title,created.by,prompt,notice,entry',
)
let conversations = parse('.session&.doc.title&.fields=doc.title')
let messages = parse(
  line`.entry&.content&${sub(MESSAGES)}&${sub(MESSAGE_FIELDS)}`,
)

// The query is a person's words or an entity id. None of the text they
// type is parsed as a graph filter.
let matching = (g: Graph, q: string) => {
  let clauses = HUMAN.test(q) || minted(q)
    ? [eq('entity.eid', q)]
    : q.split(/\s+/).map(text)
  return (which: Query) => g.read(and(...which.clauses, ...clauses, limit(12)))
}

let workAt = async (store: Store, slug: string, who: Reader, row: Bundle) => {
  let item = taskItem(row, who.person)
  if (!item || !minted(item.eid) || !await opensItem(store, who, row)) return []
  return [{
    title: item.title,
    href: taskEntityPath(slug, item.eid),
    group: `${item.kind[0].toUpperCase()}${item.kind.slice(1)} · ${slug}`,
  }]
}

let chatsAt = async (
  store: Store,
  space: Place,
  person: string,
  q: string,
  titles: Bundle[],
  lines: Bundle[],
) => {
  let found = [
    ...titles.map((row) => ({
      session: row.entity.eid,
      title: String(taskPart(row, 'doc')?.title),
      at: '',
    })),
    ...lines.map(saved).filter((line) => line.text).map((
      { session, text, id, seq },
    ) => ({
      session,
      title: excerpt(text, q),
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
    { session, title, at },
  ) => ({
    title,
    href: chatPath(space.slug, session) + at,
    group: `Conversation · ${space.slug}`,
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
  let find = matching(seenBy(store, { person: who.person, member: true }), q)
  let chat = admits('operator', who.role, reading) == 'page'
  let [items, titles, lines] = await Promise.all([
    find(work),
    chat ? find(conversations) : [],
    chat ? find(messages) : [],
  ])
  let { slug } = space
  let [results, links] = await Promise.all([
    Promise.all(items.map((row) => workAt(store, slug, who, row))),
    chatsAt(store, space, who.person, q, titles, lines),
  ])
  return [...results.flat(), ...links]
}
