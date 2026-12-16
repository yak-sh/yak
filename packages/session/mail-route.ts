import { after } from '@yaks/fp'
import type { Comp, Eid } from '@yaks/graph'
import { hook } from '@yaks/graph/plugin'

export let MAIL_SESSION = 'mail_session'
export let MAIL_RECIPIENT = 'mail_session.session'

/** Address a correspondent's mail to a session in the same write that
 * records it. The mail edge stamps the author only where it vouched for
 * the From address. The envelope still names the mailbox and reply thread. */
export let addressingMail = hook(['mail'], (bundles, tx) => {
  let arrivals = bundles.flatMap((b) => {
    let target = (b.mail as Comp | undefined)?.target
    let from = b.$actor?.by
    return typeof target == 'string' && from && !b.deliver
      ? [{ b, target, from }]
      : []
  })
  if (!arrivals.length) return bundles
  let targets = [...new Set(arrivals.map(({ target }) => target))]
  return after(tx.get(targets, ['mail_route']), (rows) => {
    let routes = new Map(
      rows.map((b) => [b.entity.eid, b.mail_route as Comp | undefined]),
    )
    let sessions = new Map<Eid, string>()
    for (let { b, target, from } of arrivals) {
      let route = routes.get(target)
      if (route?.from == from && typeof route?.session == 'string') {
        sessions.set(b.entity.eid, route.session)
      }
    }
    return bundles.map((b) => {
      let session = sessions.get(b.entity.eid)
      return session && b.mail ? { ...b, [MAIL_SESSION]: { session } } : b
    })
  })
})
