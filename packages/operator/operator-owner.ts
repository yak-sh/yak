import type { Or } from '@yaks/query/core'
// Whose each entity in the Operator's store is, kept on it as
// `owner{person}` (./vocab.ts), so a person's read is screened by one
// component rather than by every path an owner is named on: that screen, made
// per derived read, was past what workerd's SQLite takes (T-155781).
//
// An owner is what the store's components say. A person is named by the
// components that are theirs (`OWNED`), on an entity or on what it hangs on
// (`ON`): a helper's session by the session it works for, an entry by its
// session and that session's parent, a request's files by the request. An
// attachment takes the owner kept on its message, an answer the one kept on its
// request, and a comment the one kept on what it is on (`HUNG`); one whose message is gone, or that names none, is
// nobody's to read. A call, its result and a model's output are also the
// person's whose conversation made them. An entity naming nobody is nobody's;
// one naming one person is theirs; one naming more than one, or a component
// that names nobody, is nobody's to read, and keeps an owner with no person. An
// item a person's words came in (a letter, a text: @yaks/session/intake `take`)
// is the person's whose session took it, read through the input that names it.
//
// An artifact instead keeps the union of its uses (./operator-artifact.ts).
// The rule (`owning`) writes it in the commit that makes or changes what it
// is read from, so no read sees an entity without its owner or with an old
// one. A store kept before the rule had its owners written by a pass
// (operator-owner-move.ts), and is read by the paths themselves until the pass says
// it is done (yaks.app's operator-access.ts `owned`).
import type { Bundle, Comp, Plugin, Tx } from '@yaks/graph'
import { dead } from '@yaks/graph/bundle'
import { minted } from '@yaks/graph/identity'
import { inputOf } from '@yaks/session/intake'
import { after, each } from '@yaks/fp'
import { type Built, joined, line, sub } from '@yaks/query'
import { absent, and, contains, eq, or, present } from '@yaks/query/core'
import {
  artifactOwners,
  artifactsUsed,
  ASSIGNED,
  MEMBERS,
  readerTag,
} from './operator-artifact.ts'

/** What names its person as an owner, by the property that names them:
 * their conversations and the sessions working for them, their requests, the
 * conversations they hold with an assistant outside yaks.app, the wake-ups
 * and subscriptions they set, the letters and texts sent for them, the
 * contacts they gave, what they were asked or told, and their drafts.
 * A third value names the component carrying the property when it is separate. */
export const OWNED: [string, string, string?][] = [
  ['operator_session', 'person'],
  ['works_for', 'person'],
  ['operator_oracle', 'person'],
  ['operator_request', 'person'],
  ['operator_watch', 'person'],
  ['operator_event', 'person'],
  ['operator_item', 'person'],
  ['operator_handoff', 'person'],
  // A person's conversations with an assistant outside yaks.app (@yaks/connector/person-said).
  ['relayed', 'person'],
  ['agent_words', 'person'],
  ['wake', 'for'],
  // Retired, kept on a wake until contraction (./vocab.ts).
  ['operator_ask', 'person'],
  ['operator_letter', 'person'],
  // Retired, kept until its store has moved it (./phone-move.ts).
  ['operator_text', 'person'],
  ['operator_contact', 'person'],
  ['operator_approval', 'person'],
  ['context_output', 'reader'],
  ['deliver', 'to'],
  ['draft', 'by'],
  ['draft_writer', 'by'],
  ...ASSIGNED.map((
    name,
  ): [string, string, string] => [name, 'assignee', 'filed']),
]
/** What names its person only where the property is there: a memory of theirs,
 * a text sent for them, beside texts that name nobody, and a step they set. */
export const NAMED: [string, string][] = [
  ['operator_memory', 'person'],
  ['text', 'for'],
  ['step', 'author'],
]
/** What is nobody's to read as a person: the store's own tally of what every
 * person's conversations spent (@yaks/spend). */
export const UNREAD = ['spend', 'untallied']
/** What an entity hangs on, as a path to what names an owner there. */
export const ON = [
  'spawned.parent.',
  'entry.session.',
  'entry.session.spawned.parent.',
]
/** What is another entity's owner's, by the property that names that entity:
 * a file by the message it came with, an answer by the request it answers, a
 * comment by what it is on, so words kept on a person's task stay theirs, and
 * a knock by the session it is at. */
export const HUNG: [string, string][] = [
  ['attachment', 'message'],
  ['operator_answer', 'request'],
  ['comment', 'target'],
  ['knock', 'target'],
]
// What says whom the session that made something works for.
let WORKING = ['operator_session', 'works_for']
/** What is also its conversation's: a call, its result, a model's output. */
export const MADE = ['call', 'result', 'output']

/** Where a store says every entity's owner is written: the pass's cursor
 * while it goes on (operator-owner-move.ts), `done` once it has. A store made new
 * is born done. */
export let OWNERS = 'operator:owners'

/** Where a store says every attachment's and answer's owner is written, as
 * `OWNERS` does: they had none when stores first finished that pass. */
export let HUNG_OWNERS = 'operator:hung-owners'

// On stores whose owners are still being written, each path must name the
// reader or be absent. Guests also need a path naming them.
let paths = (person: string) => {
  let names = ['', ...ON].flatMap((at) =>
    OWNED.map(([name, by, comp = name]) => {
      let marker = `${at}${name}`
      let match = eq(`${at}${comp}.${by}`, person)
      return {
        claimed: or(absent(marker), match),
        named: name == comp ? match : and(present(marker), match),
      }
    })
  )
  let made = or(...MADE.map(present))
  let writer = or(
    ...WORKING.map((c) => eq(`created.via.${c}.person`, person)),
  )
  let own = NAMED.map(([name, by]) => `${name}.${by}`)
  return {
    claimed: and(
      ...own.map((at) => or(absent(at), eq(at, person))),
      ...UNREAD.map(absent),
      ...names.map((path) => path.claimed),
      or(
        and(...MADE.map(absent)),
        and(...WORKING.map((c) => absent(`created.via.${c}`))),
        writer,
      ),
    ),
    named: or(
      ...own.map((at) => eq(at, person)),
      ...names.map((path) => path.named),
      and(made, writer),
    ),
  }
}

/** What the reader owns, and for a member, the space's shared work. Older
 * decisions without a stored owner are read by the person they were filed with.
 * Until a store's summaries are `named` (./operator-summary-move.ts), what has
 * no owner may be one, so a member reads none of it. Dropping that branch is
 * what fits: a clause telling a summary from the rest nests a read past what
 * workerd's SQLite takes. */
export let visibleOwner = (
  person: string,
  member: boolean,
  kept: boolean,
  named = true,
): Or => {
  let shared = member && named
  let readers = [
    eq('owner.person', person),
    contains('owner.readers', readerTag(person)),
    ...member && kept ? [contains('owner.readers', MEMBERS)] : [],
  ]
  if (kept) {
    return or(
      ...readers,
      and(
        absent('artifact'),
        absent('owner'),
        // An ask is read by whom it is assigned to, and the rest is shared. A
        // member reads both, so only the rest need be told from an ask. Every
        // table a read names repeats this test, and workerd takes 100 KB of
        // SQL (@yaks/sql `LENGTH`): the shorter it is, the more a read can ask.
        shared
          ? or(eq('filed.assignee', person), and(...ASSIGNED.map(absent)))
          : and(or(...ASSIGNED.map(present)), eq('filed.assignee', person)),
      ),
    )
  }
  // Until message owners are backfilled, a missing owner isn't enough
  // evidence that the message (and therefore its bytes) is shared.
  let { claimed, named: theirs } = paths(person)
  return or(
    and(present('artifact'), or(...readers)),
    and(
      absent('artifact'),
      claimed,
      ...shared ? [] : [theirs],
    ),
  )
}

let NAMING = [
  ...new Set([
    ...OWNED.flatMap(([name, , comp = name]) => [name, comp]),
    ...NAMED.map(([name]) => name),
    ...UNREAD,
    'investigation_share',
  ]),
]
// What an entity's owner is read from: what names one on it, what it hangs
// on, and what made it.
let BEARING = [
  ...NAMING,
  'spawned',
  'entry',
  ...MADE,
  ...HUNG.map(([name]) => name),
  'created',
  'task_request',
]
// What an entity's part in another's owner is read from.
let PART = [...NAMING, 'spawned']

let ref = (b: Bundle | undefined, comp: string, prop: string) => {
  let v = (b?.[comp] as Comp | undefined)?.[prop]
  return v == null ? undefined : String(v)
}

// A helper looking into an odd request works as nobody with a seat
// (./operator-odd.ts `investigatorOf`), who is no person to own what it does:
// it is the person's it reports to, its parent's.
let unseated = (b: Bundle, name: string) =>
  name == 'works_for' && !!b.investigation_share

// Whom an entity's own components name: one for each that names an owner,
// null where it names nobody. A person is named by their id; a reader that
// is a key, a public snapshot's `public:<app>` (yaks.app's result-tools.ts), names
// nobody.
let named = (b: Bundle | undefined): (string | null)[] => {
  if (!b || dead(b)) return []
  return [
    ...NAMED.flatMap(([name, by]) => {
      let v = ref(b, name, by)
      return v ? [minted(v) ? v : null] : []
    }),
    ...UNREAD.flatMap((name) => b[name] ? [null] : []),
    ...OWNED.flatMap(([name, by, comp = name]) => {
      if (!b[name] || unseated(b, name)) return []
      let v = (b[comp] as Comp | undefined)?.[by]
      return [typeof v == 'string' && minted(v) ? v : null]
    }),
  ]
}

// The input that took an item's words, where one did: the one its eid
// derives, and only when that input names it.
let takenBy = (e: Bundle, at: (eid?: string) => Bundle | undefined) => {
  let input = at(inputOf(e.entity.eid))
  return ref(input, 'intake', 'item') == e.entity.eid ? input : undefined
}

/** Everyone named as an entity's owner: by it, by what it hangs on, and for
 * an item, by the session that took its words, read through `at`; null where
 * something names nobody. The request a task cites is shared as the task is. */
export let owners = (
  e: Bundle,
  at: (eid?: string) => Bundle | undefined,
): (string | null)[] => {
  if (e.task_request) return []
  let session = at(
    ref(e, 'entry', 'session') ?? ref(takenBy(e, at), 'entry', 'session'),
  )
  let via = MADE.some((c) => e[c]) ? at(ref(e, 'created', 'via')) : undefined
  return [
    ...named(e),
    ...named(at(ref(e, 'spawned', 'parent'))),
    ...named(session),
    ...named(at(ref(session, 'spawned', 'parent'))),
    ...WORKING.flatMap((c) =>
      via?.[c] && !unseated(via, c) ? [ref(via, c, 'person') ?? null] : []
    ),
  ]
}

/** The owner those make: none when nobody is named, the person when only they
 * are, and an owner with no person when more than one is or something names
 * nobody. */
export let owner = (named: (string | null)[]): Comp | null => {
  if (!named.length) return null
  let [first] = named
  return first != null && named.every((p) => p == first)
    ? { person: first }
    : { person: null }
}

type Get = (eids: string[], comps: string[]) => Bundle[] | Promise<Bundle[]>

// What a store answers, now or later: a synchronous store's transaction
// stays synchronous through here (a Durable Object's `transactionSync`).
type Maybe<T> = T | Promise<T>

// What a file or an answer hangs on: null when it names nothing, and undefined
// for anything else, an entry keeping its own answer among them.
let hangsOn = (e: Bundle): string | null | undefined => {
  let held = HUNG.filter(([name]) => e[name])
  if (!held.length) return
  let [on] = held.flatMap(([name, by]) => ref(e, name, by) ?? [])
  return on ?? (e.entry ? undefined : null)
}

/** The owner patches these entities owe: each whose kept owner is not the one
 * it makes, read through `get` in three reads: the entities, what they hang
 * on, and what their sessions hang on. A file or an answer takes the owner its
 * message or request is given here, or the one kept on it. */
export let reckon = (get: Get, eids: string[]): Maybe<Bundle[]> => {
  if (!eids.length) return []
  let held = new Map<string, Bundle>()
  let at = (eid?: string) => eid ? held.get(eid) : undefined
  let read = (want: (string | undefined)[], comps: string[]) => {
    let ids = [...new Set(want)].filter((e): e is string => !!e && !held.has(e))
    return after(ids.length ? get(ids, comps) : [], (got) => {
      for (let b of got) held.set(b.entity.eid, b)
    })
  }
  return after(get(eids, [...BEARING, 'owner', 'artifact']), (rows) => {
    let live = rows.filter((r) => !dead(r) && !r.artifact)
    let on = [...new Set(live.flatMap((e) => hangsOn(e) ?? []))]
    // An entity that hangs on nothing may be an item whose words a session
    // took: its input is read, then that input's session.
    let loose = live.filter((e) =>
      !e.entry && !e.spawned && !MADE.some((c) => e[c])
    )
    let up = (inputs: Bundle[]) =>
      live.flatMap((e) => [
        ref(e, 'spawned', 'parent'),
        ref(e, 'entry', 'session'),
        MADE.some((c) => e[c]) ? ref(e, 'created', 'via') : undefined,
      ]).concat(inputs.map((b) => ref(b, 'entry', 'session')))
    return after(
      loose.length
        ? get(loose.map((e) => inputOf(e.entity.eid)), ['intake', 'entry'])
        : [],
      (inputs) => {
        for (let b of inputs) held.set(b.entity.eid, b)
        return after(read(up(inputs), PART), () =>
          after(
            read(
              live.map((e) =>
                ref(
                  at(
                    ref(e, 'entry', 'session') ??
                      ref(takenBy(e, at), 'entry', 'session'),
                  ),
                  'spawned',
                  'parent',
                )
              ),
              NAMING,
            ),
            () =>
              after(on.length ? get(on, ['owner']) : [], (messages) => {
                let kept = new Map(messages.map((b) => [b.entity.eid, b]))
                let own = new Map(
                  live.map((e) => [e.entity.eid, owners(e, at)]),
                )
                return live.flatMap((e) => {
                  let named = own.get(e.entity.eid)!
                  let message = hangsOn(e)
                  if (!named.length && message !== undefined) {
                    let b = message == null ? undefined : kept.get(message)
                    let given = message == null ? undefined : own.get(message)
                    let holds = given?.length
                      ? owner(given)
                      : b?.owner as Comp | undefined
                    named = !b || dead(b)
                      ? [null]
                      : holds
                      ? [holds.person == null ? null : String(holds.person)]
                      : []
                  }
                  let want = owner(named)
                  let had = (e.owner as Comp | undefined) ?? null
                  return !had == !want && had?.person == want?.person &&
                      had?.readers == null
                    ? []
                    : [{
                      entity: { eid: e.entity.eid },
                      owner: want && had?.readers != null
                        ? { ...want, readers: null }
                        : want,
                    }]
                })
              }),
          ))
      },
    )
  })
}

// An entity's own part in another's owner: whom it names, and the session it
// works for, which its sessions' entries hang on too.
let part = (b: Bundle | undefined) =>
  !b || dead(b)
    ? 'gone'
    : JSON.stringify([named(b), ref(b, 'spawned', 'parent') ?? null])

// Fifty at a time, within a statement's bound values.
let fifties = (eids: string[]) =>
  Array.from(
    { length: Math.ceil(eids.length / 50) },
    (_, i) => eids.slice(i * 50, i * 50 + 50),
  )

let MADE_BY = joined(MADE.map((c) => line`.${c}`), '|')

let found = (tx: Pick<Tx, 'read'>, qs: Built[]): Maybe<string[]> =>
  each(qs, [] as string[], (out, q) =>
    after(
      tx.read(line`${sub(q)}&.fields=entity.eid`),
      (rows) => [...out, ...rows.map((r) => r.entity.eid)],
    ))

// The attachments of these messages, the answers to these requests, and the
// comments on these.
let hung = (tx: Pick<Tx, 'read'>, eids: string[]): Maybe<string[]> =>
  found(
    tx,
    fifties(eids).flatMap((list) => [
      line`.attachment.message=${list}`,
      line`.operator_answer.request=${list}`,
      line`.comment.target=${list}`,
    ]),
  )

// What follows these once their owners change: the items whose words they
// took in (`intake{item}`), and the files and answers of both.
let following = (tx: Pick<Tx, 'read' | 'get'>, eids: string[]) =>
  after(eids.length ? tx.get(eids, ['intake']) : [], (rows) => {
    let items = rows.flatMap((b) => ref(b, 'intake', 'item') ?? [])
    let all = [...new Set([...eids, ...items])]
    return after(
      all.length ? hung(tx, all) : [],
      (rest) => [...items, ...rest],
    )
  })

// The entities that hang on these: a helper's session, an entry, what a
// conversation made, and an entry of a helper's session.
let hanging = (tx: Pick<Tx, 'read'>, eids: string[]): Maybe<string[]> => {
  let ids = (qs: Built[]) => found(tx, qs)
  return after(
    ids(fifties(eids).map((list) => line`.spawned.parent=${list}`)),
    (helpers) =>
      after(
        ids(
          fifties(eids).flatMap((list) => [
            line`.entry.session=${list}`,
            line`.created.via=${list}&(${sub(MADE_BY)})`,
          ]).concat(
            fifties(helpers).map((list) => line`.entry.session=${list}`),
          ),
        ),
        (rest) => [...helpers, ...rest],
      ),
  )
}

/**
 * The rule that keeps every entity's owner, in the commit that makes or
 * changes it. Whatever a transaction writes, a caller's batch, a rule's, a
 * cascade's or a stamp's, each entity it wrote an owner is read from on is
 * given the owner it now makes, and so is everything hanging on one whose own
 * part moved: a session carried on by another person, a helper given another
 * parent, a request or conversation deleted. What hangs on an entity whose
 * owner that changed (its files, its answers, the item an input took its words
 * from) follows it. An entity's part is read as the transaction first writes
 * it, and again once its writes are done. The rule's own writes are beneath
 * it, so an owner anyone else writes is put back to the one its entity makes.
 */
export let owning = (): Plugin => ({
  name: 'operator-owner',
  track: (tx) => {
    let before = new Map<string, string>()
    let dirty = new Set<string>()
    let uses = new Set<string>(), bytes = new Set<string>()
    let used = (ids: string[]) => {
      for (let e of ids) uses.add(e)
      return after(artifactsUsed(tx, ids), (old) => {
        for (let e of old) bytes.add(e)
      })
    }
    let looked = (eids: string[]) => {
      let fresh = [...new Set(eids)].filter((e) => !before.has(e))
      return after(fresh.length ? tx.get(fresh, PART) : [], (rows) => {
        let by = new Map(rows.map((b) => [b.entity.eid, b]))
        for (let e of fresh) before.set(e, part(by.get(e)))
      })
    }
    let touches = (b: Bundle, comps: string[]) =>
      comps.some((c) => b[c] !== undefined)
    let WRITES = [...BEARING, 'owner']
    return {
      tx: {
        ...tx,
        patch: (bundles) => {
          let changes = bundles.filter((b) =>
            touches(b, [
              'attachment',
              'edge',
              'shows',
              'decision',
              'filed',
              'owner',
            ])
          )
            .map((b) => b.entity.eid)
          for (let b of bundles) {
            if (b.artifact !== undefined) bytes.add(b.entity.eid)
          }
          let bearing = bundles.filter((b) => touches(b, WRITES))
          for (let b of bearing) dirty.add(b.entity.eid)
          // The item an input takes words from is the input's person's.
          for (let b of bundles) {
            let item = ref(b, 'intake', 'item')
            if (item) dirty.add(item)
          }
          let naming = bearing.filter((b) => touches(b, PART))
            .map((b) => b.entity.eid)
          return after(
            looked(naming),
            () => after(used(changes), () => tx.patch(bundles)),
          )
        },
        remove: (entities) => {
          for (let e of entities) dirty.add(e.eid)
          return after(
            looked(entities.map((e) => e.eid)),
            () =>
              after(
                used(entities.map((e) => e.eid)),
                () => tx.remove(entities),
              ),
          )
        },
        revive: (eids) => {
          for (let e of eids) dirty.add(e)
          return after(looked(eids), () => tx.revive(eids))
        },
      },
      flush: (bundles) => {
        if (!dirty.size && !uses.size && !bytes.size) return bundles
        let wrote = [...dirty], was = new Map(before)
        dirty.clear()
        before.clear()
        return after(was.size ? tx.get([...was.keys()], PART) : [], (rows) => {
          let now = new Map(rows.map((b) => [b.entity.eid, b]))
          let moved = [...was].filter(([e, p]) => part(now.get(e)) != p)
            .map(([e]) => e)
          let put = (patches: Bundle[]): Maybe<Bundle[]> =>
            patches.length ? after(tx.patch(patches), () => patches) : []
          let settle = (eids: string[]) =>
            after(reckon((e, c) => tx.get(e, c), eids), put)
          let finish = (patches: Bundle[], ids: string[]) =>
            after(artifactsUsed(tx, [...new Set([...uses, ...ids])]), (now) => {
              let artifacts = [...new Set([...bytes, ...now])]
              bytes.clear()
              uses.clear()
              return after(
                after(artifactOwners(tx, artifacts), put),
                (audiences) => [
                  ...bundles,
                  ...[...patches, ...audiences].map((b) => ({
                    ...b,
                    $quiet: true,
                  })),
                ],
              )
            })
          return after(moved.length ? hanging(tx, moved) : [], (under) => {
            let first = [...new Set([...wrote, ...under])]
            return after(settle(first), (patches) => {
              let changed = [
                ...new Set([...moved, ...patches.map((b) => b.entity.eid)]),
              ]
              return after(following(tx, changed), (rest) => {
                return after(
                  settle([...new Set(rest)]),
                  (more) =>
                    finish([...patches, ...more], [...changed, ...rest]),
                )
              })
            })
          })
        })
      },
    }
  },
})
