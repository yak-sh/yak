import { after, system } from '@yaks/fp'
import type { Bundle, Comp, Eid, Tx } from '@yaks/graph'
import { hook } from '@yaks/graph/plugin'
import { and, eq, fields, list } from '@yaks/query'
import { SESSION } from './comp.ts'
import { OPERATING, operatorLock } from './operating.ts'

export let MAIL_SESSION = 'mail_session'
export let MAIL_RECIPIENT = 'mail_session.session'

let str = (v: unknown): string => typeof v == 'string' ? v : ''
let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp
let lookup = (rows: Bundle[]) => new Map(rows.map((b) => [b.entity.eid, b]))
let reading = (tx: Tx, ids: Eid[], names: string[]) => {
  let keys = [...new Set(ids.filter(Boolean))]
  return keys.length ? tx.get(keys, names) : []
}

type Route = { b: Bundle; fallback: Eid; holder: Eid; reply: Eid }

let recipients = (tx: Tx, routes: Route[]) =>
  after(reading(tx, routes.map((r) => r.reply), ['created']), (letters) => {
    let writers = lookup(letters)
    let author = (r: Route) => str(comp(writers.get(r.reply), 'created').via)
    return after(
      reading(
        tx,
        routes.flatMap((r) => [author(r), r.holder, r.fallback]),
        [SESSION],
      ),
      (rows) => {
        let sessions = lookup(rows)
        let session = (id: Eid) => comp(sessions.get(id), SESSION)
        let operator = (id: Eid) =>
          session(id).operator == true && session(id).ended != true
        let candidates = [
          ...new Set(routes.flatMap((r) => [author(r), r.holder])),
        ]
          .filter(operator)
        let gone = candidates.length
          ? tx.read(and(
            eq('entity.eid', list(...candidates)),
            eq(`${SESSION}.status`, list('stopped', 'failed')),
            fields('entity.eid'),
          ))
          : []
        return after(gone, (rows) => {
          let closed = lookup(rows)
          let live = (id: Eid) => operator(id) && !closed.has(id)
          return new Map(routes.map((r) => {
            let writer = author(r)
            let own = live(writer) && !session(writer).standing &&
              session(writer).persona == session(r.fallback).persona
            let id = own ? writer : live(r.holder) ? r.holder : r.fallback
            return [r.b, id]
          }))
        })
      },
    )
  })

/** Address verified correspondence in the same write that records it. The
 * sending operator's reply is personal; other mail goes to the operator
 * holding the mailbox project's lock, or to the configured conversation. */
export let addressingMail = hook(['mail'], (bundles, tx) => {
  let arrivals = bundles.flatMap((b) => {
    let target = str(comp(b, 'mail').target)
    let from = b.$actor?.by
    return target && from && !b.deliver ? [{ b, target, from }] : []
  })
  if (!arrivals.length) return bundles
  return after(
    reading(tx, arrivals.map((a) => a.target), [
      'mail_route',
      OPERATING,
      'filed',
    ]),
    (rows) => {
      let mailboxes = lookup(rows)
      let now = tx.clock?.() ?? system.now()
      let routes = arrivals.flatMap(({ b, target, from }) => {
        let box = mailboxes.get(target)
        let route = comp(box, 'mail_route')
        let fallback = str(route.session)
        return route.from == from && fallback
          ? [{
            b,
            fallback,
            project: str(comp(box, 'filed').project),
            holder: operatorLock(box, now),
            reply: str(comp(b, 'mail').reply_to),
          }]
          : []
      })
      if (!routes.length) return bundles
      return after(
        reading(tx, routes.map((r) => r.project), [OPERATING]),
        (rows) => {
          let projects = lookup(rows)
          return after(
            recipients(
              tx,
              routes.map((r) => ({
                ...r,
                holder: r.holder || operatorLock(projects.get(r.project), now),
              })),
            ),
            (byLetter) =>
              bundles.map((b) => {
                let session = byLetter.get(b)
                return session ? { ...b, [MAIL_SESSION]: { session } } : b
              }),
          )
        },
      )
    },
  )
})
