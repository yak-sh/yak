import { after } from '@yaks/fp'
import {
  type Actor,
  type Bundle,
  type Comp,
  type Plugin,
  type ReadOpts,
} from '@yaks/graph'
import { actorOf } from '@yaks/graph/provenance'
import { Denied, writes } from '@yaks/member'
import { absent, and, eq, list, or, through } from '@yaks/query/core'
import type { Vouch } from './app-authority.ts'
import { instrumentEid } from './instrument.ts'

let access = 'session_access'
let parts = ['session', 'entry', access]

// Older sessions recorded the creator without recording their role. Keep
// their conversations with that creator, and leave app-owned automation shared.
let visible = (app: string, { person, browsers }: ReadOpts) => {
  let readers = list(app, ...person ? [person] : [])
  let audience = or(
    and(absent('session'), absent(access)),
    eq(
      `${access}.reader`,
      list(app, ...person ? [person] : [], ...browsers ?? []),
    ),
    and(
      absent(access),
      or(
        eq('created.by', readers),
        and(
          absent('created.by'),
          or(
            absent('created.via'),
            ...browsers?.length ? [eq('created.via', list(...browsers))] : [],
          ),
        ),
      ),
    ),
  )
  return {
    entity: and(
      audience,
      or(absent('entry.session'), through('entry.session', audience)),
    ),
  }
}

let sessionOf = (b: Bundle) => (b.entry as Comp | undefined)?.session

/** App transcripts take their audience at creation. Entries, including
 * replies and tool results, follow the transcript through graph reads. */
export let sessionAccess = (
  app: string,
  authority: (actor: Actor | null | undefined) => Vouch | undefined,
): Plugin => ({
  name: 'yak/session-access',
  admission: () => true,
  wants: (rows) => [{ eids: rows.map((b) => b.entity.eid), comps: parts }],
  reads: ({ person, administrative }) =>
    person !== undefined && !administrative,
  scope: ({ opts }) =>
    opts.person === undefined || opts.administrative
      ? undefined
      : visible(app, opts),
  answer: ({ opts, tx, screened }, rows) => {
    if (
      screened || opts.person === undefined || opts.administrative ||
      !rows.length
    ) {
      return rows
    }
    let ids = rows.map((b) => b.entity.eid)
    return after(
      tx.get(ids, [], { visibility: visible(app, opts) }),
      (seen) => {
        let allowed = new Set(seen.map((b) => b.entity.eid))
        // An admitted rehearsal can return its own new rows after rollback.
        let missing = ids.filter((eid) => !allowed.has(eid))
        return after(missing.length ? tx.get(missing, []) : [], (held) => {
          let hidden = new Set(held.map((b) => b.entity.eid))
          return rows.filter((b) => !hidden.has(b.entity.eid))
        })
      },
    )
  },
  hooks: {
    precondition: (rows, tx, _error, context) => {
      let actor = actorOf(rows)
      let vouch = authority(actor)
      let person = vouch?.person ?? actor.by ?? null
      let via = vouch?.via ?? actor.via
      let browser = !person && via ? instrumentEid(via) : undefined
      let reader = writes(vouch?.level ?? null) ? app : person ?? browser
      let ids = rows.map((b) => b.entity.eid)
      return after(tx.get(ids, parts), (held) => {
        let found = new Map(held.map((b) => [b.entity.eid, b]))
        let stamp = () =>
          reader
            ? rows.map((b) =>
              b.session && !b[access] && !b.created &&
                !found.get(b.entity.eid)?.session &&
                !found.get(b.entity.eid)?.[access]
                ? { ...b, [access]: { reader } }
                : b
            )
            : rows
        if (context?.trusted) return stamp()
        // A different reader cannot detach a private line or append a turn
        // that would run using the private conversation's authority.
        let targets = [
          ...new Set([
            ...held.filter((b) => b.session || b.entry || b[access]).map((b) =>
              b.entity.eid
            ),
            ...rows.map(sessionOf).filter((eid): eid is string =>
              typeof eid == 'string'
            ),
          ]),
        ]
        if (!targets.length) return stamp()
        let browsers = person ? vouch?.browsers : browser ? [browser] : []
        return after(
          tx.read(and(eq('entity.eid', list(...targets))), {
            visibility: visible(app, { person, browsers }),
          }, []),
          (seen) => {
            let allowed = new Set(seen.map((b) => b.entity.eid))
            let missing = targets.filter((eid) => !allowed.has(eid))
            return after(
              missing.length ? tx.get(missing, []) : [],
              (hidden) => {
                if (hidden.length) {
                  throw new Denied(person, app, 'person', 'write', 'session')
                }
                return stamp()
              },
            )
          },
        )
      })
    },
  },
})
