// The rule on a knock or an arriving letter: whose it is, settled in the
// write that leaves it.
//
// A project wearing `helper{persona, grade, effort}` has its
// operator's routine taken by a helper (./help.ts). An item is routine when
// it is addressed to that operator and is not for the operator's own session.
//
// Addressed to the operator:
//
// - a knock at the project, at a project filed under it at any depth, or at a
//   session a person opened (`session.operator`) wearing a persona homed
//   there;
// - a letter that arrived (no `deliver`) for one of those projects or for an
//   address filed under one (@yaks/mail's `mail.target`). Replies a working
//   session may still hear (./letters.ts) go directly to it.
//
// The operator's own:
//
// - a person's act or words: `knock.from` (@yaks/notify), else whoever wrote
//   the knock or the letter, wears `person`. @yaks/mail names a letter's
//   writer only where its edge vouched for the From address, so a letter
//   that merely says it is from a person is routine. A watcher's knock
//   telling of the owner's comment or answer, his text and his mail all name
//   him so.
// - a correspondent's letter: one its domain signed for, not sent
//   automatically, from an address that is not ours (no project's, nor one
//   filed under a project). A customer waits on an answer; our own notices and
//   alerts are routine.
// - a person's words relayed: a letter at an address wearing `relay`, written
//   by a writer @yaks/mail vouched for.
// - a hand-up: the knock was written through a session wearing `helping`,
//   through one opened on a topic (@yaks/topic's `session.topic`, read by
//   name), or through a lander (@yaks/harness's `lands`, read by name), which
//   lands a helper's or a fixer's work in its place. The session that stays
//   on a topic is no helper, and a hand-up is all of its writing that reaches
//   another session.
// - a knock another session wrote to the operator's session by name: a message
//   to that session, whoever started its writer. What the system writes by
//   itself is routine: a run's ending, though it is written in the run's name,
//   and what a process writes (a bug, a wake, a watcher's knock).
//
// A routine item gets `routine{project}` in the same batch, so no listener
// ever reads it as the operator's (./listen.ts leaves it out) and
// `session_help` is owed by the commit that wrote it.

import type { Bundle, Comp, Eid } from '@yaks/graph/bundle'
import { hook } from '@yaks/graph/plugin'
import type { Tx } from '@yaks/graph'
import { writers } from '@yaks/graph'
import { after, together } from '@yaks/fp'
import { SESSION } from './comp.ts'

/** On a project: its operator's routine goes to a helper. */
export let HELPER = 'helper'
/** On a session: a helper, and the project whose operator it helps. */
export let HELPING = 'helping'
/** On a knock or a letter: a helper's to take. */
export let ROUTINE = 'routine'
/** On an address: what arrives there relays a person's words. */
export let RELAY = 'relay'
// On a session: a lander (@yaks/harness), which hands up as a helper does.
let LANDS = 'lands'

let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp
let str = (v: unknown): string => typeof v == 'string' ? v : ''
let unique = (ids: string[]): Eid[] => [...new Set(ids.filter(Boolean))]

// What an item is addressed to: a knock's target, or the entity a letter
// that arrived is for.
let target = (b: Bundle): string =>
  str(comp(b, 'knock').target) ||
  (b.mail && !b.deliver ? str(comp(b, 'mail').target) : '')

// Which of `ids` wear `name`.
let reading = (tx: Tx, ids: Eid[], names: string[]) =>
  ids.length ? tx.get(ids, names) : []

let wearing = (tx: Tx, ids: Eid[], name: string) =>
  after(
    reading(tx, ids, [name]),
    (rows) => new Set(rows.filter((b) => b[name]).map((b) => b.entity.eid)),
  )

// Which of these writers are our own addresses: a project's, or one filed
// under a project.
let ours = (tx: Tx, ids: Eid[]) =>
  after(
    reading(tx, ids, ['project', 'filed']),
    (rows) =>
      new Set(
        rows.filter((b) => b.project || comp(b, 'filed').project)
          .map((b) => b.entity.eid),
      ),
  )

// How far up a line of projects is followed: a longer one is a cycle.
let DEPTH = 8

// The nearest project wearing `helper` at or above each of these projects.
// An operator hears what is held for its persona's home and for every
// project filed under it (./listen.ts `below`), so its helper takes the same.
let nearest = (tx: Tx, projects: Eid[]) => {
  let found = new Map<Eid, Eid>()
  let at = new Map(projects.map((p) => [p, p]))
  let find = (depth: number): typeof found | Promise<typeof found> => {
    if (!at.size || depth == DEPTH) return found
    return after(
      tx.get(unique([...at.values()]), [HELPER, 'project', 'filed']),
      (rows) => {
        let byId = new Map(rows.map((b) => [b.entity.eid, b]))
        for (let [start, here] of at) {
          let b = byId.get(here)
          let up = b?.project ? str(comp(b, 'filed').project) : ''
          if (b?.[HELPER]) found.set(start, here)
          if (b?.[HELPER] || !up) at.delete(start)
          else at.set(start, up)
        }
        return find(depth + 1)
      },
    )
  }
  return find(0)
}

// The helped project each addressed entity leads to: from a project, itself
// or the nearest above it; from a session a person opened, the home of the
// persona it wears; from an address, the project it is filed under.
let helped = (tx: Tx, targets: Eid[]) =>
  after(
    tx.get(targets, [HELPER, SESSION, 'project', 'email', 'filed']),
    (rows) => {
      let worn = (b: Bundle) =>
        comp(b, SESSION).operator == true ? str(comp(b, SESSION).persona) : ''
      return after(
        reading(tx, unique(rows.map(worn)), ['persona']),
        (personas) => {
          let home = new Map(personas.map((b) => [
            b.entity.eid,
            str(comp(b, 'persona').home),
          ]))
          let lead = (b: Bundle) =>
            b[HELPER] || b.project ? b.entity.eid : home.get(worn(b)) ??
              (b.email ? str(comp(b, 'filed').project) : '')
          return after(nearest(tx, unique(rows.map(lead))), (projects) =>
            new Map(rows.flatMap((b) => {
              let project = projects.get(lead(b))
              return project ? [[b.entity.eid, project] as const] : []
            })))
        },
      )
    },
  )

// The letters among these that answer one another session wrote and may
// still hear the answer to: that session's, not the project's. A session a
// person opened is the operator the letter is addressed to already.
let answering = (tx: Tx, letters: Bundle[]) => {
  let to = (b: Bundle) => str(comp(b, 'mail').reply_to)
  return after(
    reading(tx, unique(letters.map(to)), ['created']),
    (answered) => {
      let writer = new Map(answered.map((b) => [
        b.entity.eid,
        str(comp(b, 'created').via),
      ]))
      return after(
        reading(tx, unique([...writer.values()]), [SESSION]),
        (sessions) => {
          let open = new Set(
            sessions
              .filter((b) =>
                b[SESSION] && comp(b, SESSION).ended != true &&
                comp(b, SESSION).operator != true
              ).map((b) => b.entity.eid),
          )
          return new Set(
            letters.filter((b) => open.has(writer.get(to(b)) ?? '')),
          )
        },
      )
    },
  )
}

// The knocks that go straight to the session they name (the head of this
// file). A run's ending carries its `outcome`: beside a comment on the task it
// worked, or with no `about` where it worked none. The other knock with an
// outcome tells of a task parked on a person's answer.
let directKnocks = (tx: Tx, knocks: Bundle[], via: (b: Bundle) => string) =>
  after(
    together([
      reading(tx, unique(knocks.map(via)), [
        HELPING,
        SESSION,
        'spawned',
        LANDS,
      ]),
      reading(tx, unique(knocks.map(target)), [SESSION]),
    ]),
    ([writing, named]) => {
      let senders = new Map(writing.map((b) => [b.entity.eid, b]))
      let sessions = new Map(
        named.filter((b) => b[SESSION]).map((b) => [b.entity.eid, b]),
      )
      let ending = (b: Bundle) => {
        let { outcome, about } = comp(b, 'knock')
        return !!outcome && (!!b.comment || !about)
      }
      // A child can finish after its operator hands the project off. Its
      // receipt reaches the standing successor directly.
      let inherited = (b: Bundle, parent: string) =>
        !!b.comment && !!parent && parent != target(b) &&
        !!comp(sessions.get(target(b)), SESSION).standing
      return new Set(knocks.filter((b) => {
        let from = senders.get(via(b))
        if (!from) return false
        return from[HELPING] || from[LANDS] || comp(from, SESSION).topic ||
          (ending(b)
            ? inherited(b, str(comp(from, 'spawned').parent))
            : from[SESSION] && sessions.has(target(b)))
      }))
    },
  )

// These reads run before the write. Keep the chain synchronous over SQLite
// so a Durable Object commits the items and their routing together.
let routed = (bundles: Bundle[], items: Bundle[], tx: Tx) =>
  after(helped(tx, unique(items.map(target))), (project) => {
    let mine = items.filter((b) => project.has(target(b)))
    if (!mine.length) return bundles
    let knocks = mine.filter((b) => b.knock)
    let letters = mine.filter((b) => !b.knock)
    let writer = writers(bundles)
    let from = (b: Bundle) =>
      str(comp(b, 'knock').from) || str(writer(b.entity.eid).by)
    let via = (b: Bundle) => str(writer(b.entity.eid).via)
    return after(
      together([
        wearing(tx, unique(mine.map(from)), 'person'),
        directKnocks(tx, knocks, via),
        answering(tx, letters),
        wearing(tx, unique(letters.map(target)), RELAY),
        ours(tx, unique(letters.map(from))),
      ]),
      ([people, direct, theirs, relays, own]) => {
        let outside = (b: Bundle) => {
          let { verified, automatic } = comp(b, 'mail')
          return verified == true && !automatic && !own.has(from(b))
        }
        let routine = new Set([
          ...knocks.filter((b) => !people.has(from(b)) && !direct.has(b)),
          ...letters.filter((b) =>
            !people.has(from(b)) && !theirs.has(b) && !outside(b) &&
            !(relays.has(target(b)) && from(b))
          ),
        ])
        return bundles.map((b) =>
          routine.has(b)
            ? { ...b, [ROUTINE]: { project: project.get(target(b)) } }
            : b
        )
      },
    )
  })

/** The write hook that marks a routine knock or letter `routine{project}`. */
export let routing = hook(
  ['knock', 'mail'],
  (bundles, tx) => {
    // A sign-in code is nobody's to take (./letters.ts).
    let items = bundles.filter((b) =>
      target(b) && !(ROUTINE in b) && comp(b, 'mail').sign_in != true
    )
    return items.length ? routed(bundles, items, tx) : bundles
  },
)
