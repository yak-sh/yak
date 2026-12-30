import { after } from '@yaks/fp'
import {
  type Actor,
  type Bundle,
  type Comp,
  comps,
  dead,
  type Plugin,
  type ReadOpts,
} from '@yaks/graph'
import { actorOf } from '@yaks/graph/provenance'
import { Denied, personalsIn, writes } from './mod.ts'
import { absent, and, eq, list, or, through } from '@yaks/query/core'
import type { Vocab } from '@yaks/vocab'
import type { Vouch } from './app-authority.ts'
import { instrumentEid } from '@yaks/platform/instrument'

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

// A patch that only takes components off a row, none of them the transcript's.
let strips = (b: Bundle) =>
  !dead(b) &&
  comps(b).every(([name, comp]) => comp === null && !parts.includes(name))

let sessionOf = (b: Bundle) => (b.entry as Comp | undefined)?.session

/** App transcripts take their audience at creation. Entries, including
 * replies and tool results, follow the transcript through graph reads. An
 * editor's transcript is shared, unless its row wears a component the app's
 * `vocab` declares `personal` (@yaks/member): that one is its writer's alone,
 * lines included. */
export let sessionAccess = (
  app: string,
  authority: (actor: Actor | null | undefined) => Vouch | undefined,
  vocab?: Vocab,
): Plugin => {
  let personal = Object.entries(vocab ? personalsIn(vocab) : {})
    .flatMap(([name, by]) => by == 'entity' ? [] : [name])
  return {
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
            // No scope admits a deleted row the store keeps no history of:
            // it stays, so a write's answer names what it deleted. Which of
            // those this caller may be told of is judged before this
            // (@yaks/graph/trash `readDeletions`).
            return rows.filter((b) => dead(b) || !hidden.has(b.entity.eid))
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
        let own = person ?? browser
        let shared = writes(vouch?.level ?? null) ? app : own
        let readerOf = (b: Bundle) =>
          personal.some((name) => b[name]) ? own : shared
        let ids = rows.map((b) => b.entity.eid)
        return after(tx.get(ids, parts), (held) => {
          let found = new Map(held.map((b) => [b.entity.eid, b]))
          let stamp = () =>
            rows.map((b) => {
              let reader = readerOf(b)
              return reader && b.session && !b[access] && !b.created &&
                  !found.get(b.entity.eid)?.session &&
                  !found.get(b.entity.eid)?.[access]
                ? { ...b, [access]: { reader } }
                : b
            })
          if (context?.trusted) return stamp()
          // A different reader cannot detach a private line or append a turn
          // that would run using the private conversation's authority. The
          // app's own worker, which reads every transcript (`callerRead`), may
          // take other components off a transcript's row, such as a schedule's
          // call. It adds none: a call there could run as the person.
          let kept = new Set(
            rows.filter((b) => person != app || !strips(b)).map((b) =>
              b.entity.eid
            ),
          )
          let targets = [
            ...new Set([
              ...held.filter((b) =>
                b.entry || (b.session || b[access]) && kept.has(b.entity.eid)
              ).map((b) => b.entity.eid),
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
  }
}

export type Audience = {
  reader: string
  visitor: string
  browser?: string
  share: string
}

export let audienceOf = (row?: Bundle): Audience | undefined => {
  let access = row?.session_access as Audience | undefined
  return access?.visitor ? access : undefined
}
