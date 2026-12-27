import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/guard'
import { human } from '@yaks/id'
import { SESSION } from './comp.ts'
import { ended, operatorOf } from './listen.ts'
import { MAIL_SESSION } from './mail-route.ts'

let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp
let str = (v: unknown): string => typeof v == 'string' ? v : ''
let ref = (b: Bundle | undefined, name: string, prop: string) =>
  str(comp(b, name)[prop])

type G = Pick<Graph, 'vocab' | 'get' | 'read' | 'apply'>

let readers = async (g: G, letter: Bundle, prior: Bundle, writer?: Bundle) => {
  let ids = [
    ...new Set([
      ref(letter, 'mail', 'target'),
      ref(prior, 'mail', 'target'),
      ref(writer, SESSION, 'task'),
      ref(writer, SESSION, 'persona'),
      ref(prior, 'created', 'by'),
    ].filter(Boolean)),
  ]
  let rows = new Map((await g.get(
    ids,
    ['project', 'filed', 'persona'].filter((c) => g.vocab.comp(c)),
  )).map((b) => [b.entity.eid, b]))
  return [
    ...new Set(
      ids.map((id) => {
        let row = rows.get(id)
        return row?.project
          ? id
          : ref(row, 'filed', 'project') || ref(row, 'persona', 'home')
      }).filter(Boolean),
    ),
  ]
}

// Only verified replies from the recipient of one of our outgoing letters
// can fall back to an operator. A guessed Message-ID alone isn't enough.
let answers = (letter: Bundle, prior: Bundle | undefined) => {
  let to = ref(prior, 'mail', 'to')
  let by = ref(letter, 'created', 'by')
  return !!prior?.deliver && (
    !!to && ref(letter, 'mail', 'from') == to ||
    !!by && ref(prior, 'deliver', 'to') == by
  )
}

/** An unread reply is the writer's while they can hear. Once they cannot,
 * use the addressed project, or the sending project's operator even if the
 * reply address has no address-book entry. Keep the original envelope intact. */
export let handoffReply = async (g: G, eid: Eid): Promise<void> => {
  let [letter] = await g.get([eid], [
    'mail',
    'created',
    'deliver',
    'comment',
    'notified',
    'routine',
    MAIL_SESSION,
  ])
  let mail = comp(letter, 'mail')
  if (
    !letter || letter.deliver || letter.comment || letter.notified ||
    letter.routine ||
    ref(letter, MAIL_SESSION, 'session') || mail.verified != true ||
    mail.public || mail.automatic ||
    !mail.reply_to
  ) return
  let [prior] = await g.get([String(mail.reply_to)], [
    'mail',
    'deliver',
    'created',
  ])
  if (!prior || !answers(letter, prior)) return
  let via = ref(prior, 'created', 'via')
  let [writer] = via ? await g.get([via], [SESSION]) : []
  if (writer?.[SESSION] && !(await ended(g, [writer])).has(via)) return
  for (let project of await readers(g, letter, prior, writer)) {
    let session = await operatorOf(g, project)
    if (!session || session == via) continue
    try {
      await g.apply([{
        entity: { eid },
        [MAIL_SESSION]: { session },
        $was: {
          notified: { at: token(null) },
          [MAIL_SESSION]: { session: token(null) },
        },
      }], { trusted: true, stamp: false })
    } catch (error) {
      if (!(error instanceof Stale)) throw error
    }
    return
  }
  throw new Error(
    `No operator can hear reply ${human(g.vocab)(letter)} to ${
      human(g.vocab)(prior)
    }`,
  )
}
