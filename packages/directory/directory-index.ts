// A directory write keeps the keys its published lists page through, and the
// figures a list counts a space by (`holds`), so a page reads only its own
// rows. The source rows still say what happened: the keys follow the
// transaction, including removals, restores and changes to a seat's person or
// space.
import { after, each } from '@yaks/fp'
import { type Bundle, type Comp, type Plugin, type Tx } from '@yaks/graph'
import { line } from '@yaks/query'
import { isTestAddress, isTestNumber } from '@yaks/platform/bots'
import { platformSpace } from '@yaks/platform/names'

let part = (r: Bundle | undefined, name: string) =>
  r?.[name] as Comp | undefined
let ref = (r: Bundle | undefined, name: string, prop: string) =>
  String(part(r, name)?.[prop] ?? '')
let id = (r: Bundle) => r.entity.eid
let unique = (keys: string[]) => [...new Set(keys.filter(Boolean))]
let byId = (rows: Bundle[]) => new Map(rows.map((r) => [id(r), r]))
let writes = (b: Bundle, parts: string[]) =>
  parts.some((name) => b[name] !== undefined)

export let testEvidence = (row?: Bundle): boolean => {
  let client = part(row, 'newcomer')?.client
  return isTestAddress(ref(row, 'email', 'address')) ||
    isTestNumber(ref(row, 'phone', 'number')) ||
    client != null && client != 'browser'
}

let explicit = (row?: Bundle) => !!row?.test && !part(row, 'test')?.inferred
let testOf = (row?: Bundle) =>
  !!row?.person && (explicit(row) || testEvidence(row))

let latest = (...times: unknown[]) =>
  times.reduce<string | null>(
    (at, time) => typeof time == 'string' && (!at || time > at) ? time : at,
    null,
  )
let used = (r?: Bundle) => part(r, 'used')?.at
let signedIn = (r?: Bundle) => part(r, 'signed_in')?.at
let orderAt = (r: Bundle) => part(r, 'directory_order')?.at
let ordered = (row: Bundle, kind: string, test: boolean, at: string | null) => {
  let order = part(row, 'directory_order')
  let visible = test ? null : kind
  return order?.kind == kind && (order.visible_kind ?? null) == visible &&
      (order.at ?? null) == at
    ? undefined
    : { kind, visible_kind: visible, at }
}
let marked = (row: Bundle, test: boolean) =>
  test == !!row.test ? undefined : test ? { inferred: true } : null

let patch = (row: Bundle, words: Record<string, Comp | null | undefined>) =>
  Object.values(words).some((p) => p !== undefined)
    ? [{
      entity: row.entity,
      ...Object.fromEntries(
        Object.entries(words).filter(([, value]) => value !== undefined),
      ),
    }]
    : []

let write = (made: Bundle[], rows: Bundle[]): void => {
  made.push(...rows)
}

let PARTS = [
  'person',
  'email',
  'phone',
  'newcomer',
  'test',
  'used',
  'signed_in',
  'space',
  'app',
  'trashed',
  'member',
  'referral',
  'directory_order',
]
let ACTIVITY = ['used', 'signed_in', 'app', 'space']
let STRUCTURE = PARTS.filter((name) => !ACTIVITY.includes(name))

// Rows as they stand, with what this pass has `made` folded in: a pass reads
// its own patches back no sooner than the write commits, so a space it marks
// test, or moves in its listing, reads so to its apps, owners and invites
// only through `made`.
let readBy = (tx: Tx, eids: string[], comps: string[], made: Bundle[] = []) => {
  if (!eids.length) return []
  let found = tx.get(eids, comps)
  if (!made.length) return found
  return after(
    found,
    (rows) =>
      rows.map((r) =>
        made.filter((m) => id(m) == id(r)).reduce((row, m) => {
          let next = { ...row }
          for (let name of comps) {
            if (m[name] === null) delete next[name]
            else if (m[name]) {
              next[name] = { ...part(row, name), ...part(m, name) }
            }
          }
          return next
        }, r)
      ),
  )
}

type Times = Map<string, string | null>
let advance = (times: Times, eid: string, at: unknown) =>
  times.set(eid, latest(times.get(eid), at))
let activityOf = (row: Bundle) =>
  latest(used(row), row.person ? signedIn(row) : null)
let indexed = (row: Bundle, kind: string) =>
  !ordered(row, kind, !!row.test, latest(orderAt(row)))
let KINDS = ['person', 'space', 'app']

// The maximum of unchanged sources and an advancing source can only advance.
// Rebuild from the sources when a timestamp falls or a listing needs seeding.
let advances = (before: Map<string, Bundle | undefined>, rows: Bundle[]) => {
  let spaces: Times = new Map(), people = new Map<string, Bundle>()
  let apps: Bundle[] = []
  if (before.size != rows.length) return
  for (let row of rows) {
    let eid = id(row), was = before.get(eid)
    if (!was || row.member || row.referral) return
    let kinds = KINDS.filter((kind) => row[kind])
    if (
      kinds.length > 1 || KINDS.some((kind) => !!row[kind] != !!was[kind])
    ) return
    let [kind] = kinds
    if (!kind) continue
    let at = activityOf(row), prior = activityOf(was)
    if (
      !indexed(row, kind) ||
      prior && prior > (at ?? '') ||
      prior && prior > (latest(orderAt(row)) ?? '')
    ) return
    if (row.person) {
      if (testOf(row) != !!row.test) return
      people.set(eid, row)
    }
    if (row.space) {
      if (
        platformSpace(part(row, 'space')) !=
          platformSpace(part(was, 'space'))
      ) return
      advance(spaces, eid, at)
    }
    if (row.app) {
      let space = ref(row, 'app', 'space')
      if (!space || space != ref(was, 'app', 'space')) return
      advance(spaces, space, row.trashed ? null : at)
      apps.push(row)
    }
  }
  return { spaces, people, apps }
}

let advanceOrder = (row: Bundle, kind: string, at: unknown) =>
  patch(row, {
    directory_order: ordered(row, kind, !!row.test, latest(orderAt(row), at)),
  })

let advancePeople = (
  tx: Tx,
  people: Map<string, Bundle>,
  owners: Times,
) =>
  after(
    readBy(tx, [...owners.keys()].filter((eid) => !people.has(eid)), [
      'person',
      'test',
      'directory_order',
    ]),
    (rows) => {
      let accounts = rows.filter((r) => r.person)
      if (accounts.some((r) => !indexed(r, 'person'))) return
      return [
        ...accounts.flatMap((r) =>
          advanceOrder(r, 'person', owners.get(id(r)))
        ),
        ...[...people.values()].flatMap((r) =>
          advanceOrder(r, 'person', latest(activityOf(r), owners.get(id(r))))
        ),
      ]
    },
  )

let advanceActivity = (
  tx: Tx,
  { spaces, people, apps }: NonNullable<ReturnType<typeof advances>>,
) =>
  after(
    readBy(tx, [...spaces.keys()], [
      'space',
      'test',
      'directory_order',
      'holds',
    ]),
    (rows) => {
      let by = byId(rows)
      if (
        rows.length != spaces.size || rows.some((r) =>
          !r.space || !indexed(r, 'space') ||
          typeof part(r, 'holds')?.apps != 'number'
        ) ||
        apps.some((r) => !!r.test != !!by.get(ref(r, 'app', 'space'))?.test)
      ) return
      let made = rows.flatMap((r) =>
        advanceOrder(r, 'space', spaces.get(id(r)))
      )
      let moved = made.map(id).filter((eid) =>
        !platformSpace(part(by.get(eid), 'space'))
      )
      return after(
        moved.length
          ? tx.read(line`.member.space=${moved}&.member.role=owner`, {}, [
            'member',
          ])
          : [],
        (seats) => {
          let owners: Times = new Map()
          for (let seat of seats) {
            let person = ref(seat, 'member', 'person')
            if (person) {
              advance(
                owners,
                person,
                spaces.get(ref(seat, 'member', 'space')),
              )
            }
          }
          return after(
            advancePeople(tx, people, owners),
            (accounts) =>
              accounts && [
                ...made,
                ...accounts,
                ...apps.flatMap((r) =>
                  patch(r, {
                    directory_order: ordered(
                      r,
                      'app',
                      !!r.test,
                      latest(used(r)),
                    ),
                  })
                ),
              ],
          )
        },
      )
    },
  )

let changed = (
  tx: Tx,
  before: Map<string, Bundle | undefined>,
  rows: Bundle[],
  made: Bundle[],
) => {
  let now = byId(rows)
  let old = [...before.values()].flatMap((r) => r ? [r] : [])
  let touched = [...old, ...rows]
  let accounts = unique(touched.filter((r) => r.person).map(id))
  let moved = accounts.filter((eid) => {
    let was = before.get(eid), has = now.get(eid)
    return testOf(has) != !!was?.test || !!was?.person != !!has?.person
  })
  let places = unique(touched.flatMap((r) => [
    r.space ? id(r) : '',
    ref(r, 'member', 'space'),
    ref(r, 'app', 'space'),
  ]))
  let owners = unique(
    touched.filter((r) => part(r, 'member')?.role == 'owner')
      .map((r) => ref(r, 'member', 'person')),
  )
  return after(
    moved.length ? tx.read(line`.member.person=${moved}`, {}, ['member']) : [],
    (seats) =>
      after(
        indexSpaces(
          tx,
          unique([...places, ...seats.map((s) => ref(s, 'member', 'space'))]),
          made,
        ),
        ({ people, apps }) =>
          after(
            indexPeople(tx, unique([...accounts, ...owners, ...people]), made),
            () =>
              after(
                indexApps(
                  tx,
                  unique([...rows.filter((r) => r.app).map(id), ...apps]),
                  made,
                ),
                () =>
                  indexInvites(tx, rows.filter((r) => r.referral), moved, made),
              ),
          ),
      ),
  )
}

let indexSpaces = (tx: Tx, spaces: string[], made: Bundle[]) =>
  each(
    spaces,
    { people: [] as string[], apps: [] as string[] },
    (out, eid) =>
      after(
        tx.get([eid], ['space', 'used', 'test', 'directory_order', 'holds']),
        ([r]) => {
          if (!r?.space) return out
          return after(
            tx.read(
              line`.member.space=${eid}`,
              {},
              ['member'],
            ),
            (seats) =>
              after(
                readBy(
                  tx,
                  unique(seats.map((s) => ref(s, 'member', 'person'))),
                  [
                    'person',
                    'email',
                    'phone',
                    'newcomer',
                    'test',
                  ],
                ),
                (members) =>
                  after(
                    tx.read(line`.app.space=${eid}`, {}, ['used', 'trashed']),
                    (apps) => {
                      let by = byId(members)
                      let live = apps.filter((a) => !a.trashed)
                      let test = seats.length > 0 &&
                        seats.every((s) =>
                          testOf(by.get(ref(s, 'member', 'person')))
                        )
                      let at = latest(
                        used(r),
                        ...live.map(used),
                      )
                      let order = ordered(r, 'space', test, at)
                      if (test != !!r.test) out.apps.push(...apps.map(id))
                      if (
                        order && part(r, 'directory_order')?.at != at &&
                        !platformSpace(part(r, 'space'))
                      ) {
                        out.people.push(
                          ...seats.filter((s) =>
                            part(s, 'member')?.role == 'owner'
                          )
                            .map((s) => ref(s, 'member', 'person')),
                        )
                      }
                      return after(
                        write(
                          made,
                          patch(r, {
                            test: marked(r, test),
                            directory_order: order,
                            holds: part(r, 'holds')?.apps == live.length
                              ? undefined
                              : { apps: live.length },
                          }),
                        ),
                        () => out,
                      )
                    },
                  ),
              ),
          )
        },
      ),
  )

let indexPeople = (tx: Tx, people: string[], made: Bundle[]) =>
  after(
    readBy(tx, people, PARTS, made),
    (rows) =>
      each<Bundle, void>(rows.filter((r) => r.person), undefined, (_, r) =>
        after(
          tx.read(
            line`.member.person=${id(r)}&.member.role=owner`,
            {},
            ['member'],
          ),
          (seats) =>
            after(
              readBy(
                tx,
                unique(seats.map((s) => ref(s, 'member', 'space'))),
                ['space', 'directory_order'],
                made,
              ),
              (spaces) => {
                let test = testOf(r)
                let at = latest(
                  used(r),
                  signedIn(r),
                  ...spaces.filter((s) => !platformSpace(part(s, 'space')))
                    .map((s) => part(s, 'directory_order')?.at),
                )
                return write(
                  made,
                  patch(r, {
                    test: marked(r, test),
                    directory_order: ordered(r, 'person', test, at),
                  }),
                )
              },
            ),
        )),
  )

let indexApps = (tx: Tx, apps: string[], made: Bundle[]) =>
  after(
    readBy(tx, apps, ['app', 'test', 'used', 'directory_order'], made),
    (rows) =>
      after(
        readBy(
          tx,
          unique(rows.map((r) => ref(r, 'app', 'space'))),
          ['space', 'test'],
          made,
        ),
        (spaces) => {
          let by = byId(spaces)
          return write(
            made,
            rows.filter((r) => r.app).flatMap((r) => {
              let space = by.get(ref(r, 'app', 'space'))
              let test = !space?.space || !!space.test
              return patch(r, {
                test: marked(r, test),
                directory_order: ordered(r, 'app', test, latest(used(r))),
              })
            }),
          )
        },
      ),
  )

let indexInvites = (tx: Tx, own: Bundle[], moved: string[], made: Bundle[]) =>
  after(
    moved.length
      ? tx.read(
        line`.referral.inviter=${moved}|.referral.invitee=${moved}`,
        {},
        ['referral', 'test', 'directory_order'],
      )
      : [],
    (found) => {
      let rows = [...byId([...own, ...found]).values()]
      let parties = (r: Bundle) =>
        [
          ref(r, 'referral', 'invitee'),
          ref(r, 'referral', 'inviter'),
        ].filter(Boolean)
      return after(
        readBy(tx, unique(rows.flatMap(parties)), ['person', 'test'], made),
        (people) => {
          let by = byId(people)
          return write(
            made,
            rows.flatMap((r) =>
              patch(r, {
                test: marked(
                  r,
                  parties(r).some((p) =>
                    !by.get(p)?.person || !!by.get(p)?.test
                  ),
                ),
                directory_order: ordered(r, 'referral', false, null),
              })
            ),
          )
        },
      )
    },
  )

export let directoryIndex = (): Plugin => ({
  name: 'directory-index',
  track: (tx) => {
    let before = new Map<string, Bundle | undefined>()
    let structure = false
    let see = (eids: string[]) => {
      let fresh = unique(eids).filter((eid) => !before.has(eid))
      return after(readBy(tx, fresh, PARTS), (rows) => {
        let by = byId(rows)
        for (let eid of fresh) before.set(eid, by.get(eid))
      })
    }
    return {
      tx: {
        ...tx,
        patch: (rows) => {
          let touched = rows.filter((r) => writes(r, PARTS))
          structure ||= rows.some((r) => r.holds !== undefined) ||
            touched.some((r) => writes(r, STRUCTURE))
          return after(
            see(touched.map(id)),
            () => tx.patch(rows),
          )
        },
        remove: (rows) => {
          structure ||= rows.length > 0
          return after(see(rows.map((r) => r.eid)), () => tx.remove(rows))
        },
      },
      flush: (bundles) => {
        if (!before.size) return bundles
        let was = before
        let reconcile = structure
        before = new Map()
        structure = false
        return after(tx.get([...was.keys()], PARTS), (rows) => {
          let activity = reconcile ? undefined : advances(was, rows)
          return after(
            activity && advanceActivity(tx, activity),
            (increment) => {
              let rebuild = () => {
                let made: Bundle[] = []
                return after(changed(tx, was, rows, made), () => made)
              }
              return after(
                increment ?? rebuild(),
                (made) =>
                  made.length
                    ? after(tx.patch(made), () => [
                      ...bundles,
                      ...made.map((r) => ({ ...r, $quiet: true })),
                    ])
                    : bundles,
              )
            },
          )
        })
      },
    }
  },
})
