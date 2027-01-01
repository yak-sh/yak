// A door is a number or address words came in through. Its role is an
// ordinary doc the space's persona reads, titled for the door, such as "Your
// role on calls to (866) 812-0002": no component of its own. Here a turn is
// told which door it came through, and a call finds the role for the number
// called.
import type { Comp, Eid, Graph } from '@yaks/graph'
import { shown } from '@yaks/phone'
import { line } from '@yaks/query'
import { TEXTED } from './operator-arrival.ts'
import { personaFor } from './operator-model.ts'
import type { Request } from './operator-receive.ts'
import { LETTERED } from './operator-writers.ts'

export type Door = { kind: 'calls' | 'texts' | 'mail'; at: string }

type Source = Pick<Graph, 'read' | 'get'>

/** The door words came through: the number a call or text reached, or the
 * address a letter was sent to (`mailed`). None for a screen of yaks.app. */
export let doorOf = (
  { channel, reply_to = '' }: Pick<Request, 'channel' | 'reply_to'>,
  mailed?: string,
): Door | undefined => {
  if (LETTERED.has(channel)) {
    return mailed ? { kind: 'mail', at: mailed } : undefined
  }
  if (!reply_to.startsWith('+')) return
  if (channel == 'voice') return { kind: 'calls', at: reply_to }
  if (TEXTED.has(channel)) return { kind: 'texts', at: reply_to }
}

let digits = (s: string) => s.replace(/\D/g, '')

/** Whether `title` is the role's for `door`, however its number is written.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { titled } from '@yaks/operator/operator-role'
 * let door = { kind: 'calls' as const, at: '+18668120002' }
 * equal(titled('Your role on calls to (866) 812-0002', door), true)
 * equal(titled('Your role on texts to (866) 812-0002', door), false)
 * ```
 */
export let titled = (title: string, { kind, at }: Door): boolean => {
  let head = `your role on ${kind} to `
  let said = title.toLowerCase()
  if (!said.startsWith(head)) return false
  let rest = said.slice(head.length)
  return kind == 'mail'
    ? rest.startsWith(at.toLowerCase())
    : digits(rest).includes(digits(at).slice(-10))
}

/** The role the persona of `space` reads for `door`, where it has one. */
export let roleOf = async (
  g: Source,
  space: Eid,
  door: Door,
): Promise<{ title: string; body: string } | undefined> => {
  let reads = await g.read(line`.reads .edge.from=${personaFor(space)}`)
  let docs = await g.get(
    reads.map((b) => String((b.edge as Comp).to) as Eid),
    ['doc'],
  )
  let doc = docs.map((b) => b.doc as Comp | undefined)
    .find((d) => titled(String(d?.title ?? ''), door))
  if (doc) return { title: String(doc.title), body: String(doc.body ?? '') }
}

// Whether `person` has said anything to this Operator before `item`, by any
// way a person's own words come.
let talked = async (g: Source, person: string, item: string) =>
  (await g.read(
    line`(.operator_item.person=${person}&.operator_arrival.channel=voice,text,rcs,texted,group,signup,email,letter,chat,update,app-content|.operator_request.person=${person}&.operator_request.channel=voice,text,rcs,texted,group,signup,email,letter,chat,update,app-content)&.fields=entity.eid&.limit=2`,
  )).some((b) => b.entity.eid != item)

let REACHED = {
  calls: 'They called',
  texts: 'They texted',
  mail: 'They wrote to',
}

/** What a turn is told of the door its words (`item`) came through, before
 * how they came: which it is, whether its person has talked with the Operator
 * before, and the role it has there. Nothing for words from a screen. Of a
 * caller who may not be that person (`unknown`), it says nothing of before. */
export let arrivedBy = async (
  g: Source,
  space: Eid,
  request: Pick<Request, 'channel' | 'reply_to' | 'person'>,
  item: string,
  unknown = false,
): Promise<string> => {
  let mail = LETTERED.has(request.channel)
    ? (await g.get([item as Eid], ['mail']))[0]?.mail as Comp | undefined
    : undefined
  let door = doorOf(request, mail?.to as string | undefined)
  if (!door) return ''
  let [before, role] = await Promise.all([
    unknown ? undefined : talked(g, request.person, item),
    roleOf(g, space, door),
  ])
  return [
    `${REACHED[door.kind]} ${door.kind == 'mail' ? door.at : shown(door.at)}.`,
    ...before == null ? [] : [
      before
        ? 'They have talked with you before.'
        : 'This is the first time they have talked with you here.',
    ],
    ...role
      ? [
        `Your role there is your Read “${role.title}”: open it with read_open, unless you already have in this conversation.`,
      ]
      : [],
    '',
  ].join(' ')
}
