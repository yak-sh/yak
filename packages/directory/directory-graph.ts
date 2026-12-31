import { directoryIndex } from './directory-index.ts'
// A person's own space minted inside the write that mints it (T-148852): the
// request `$own{person, want?}` becomes the batch directory.ts `owning`
// decides over this transaction's own reads, so it reads the person's seats,
// their row and which addresses are free as the write finds them. Two asks at
// once (a sign-in settling behind its answer, and the first page it sent the
// person to) are two transactions one after the other, and the second finds
// the first's seat and writes nothing. Before, the gateway read, decided and
// wrote in five trips, and an ask landing between another's reads minted a
// second space at the next free address.
//
// The platform's alone: what it writes is the kernel's (a person's `started`,
// a space's `starter`), so a request that is not trusted is refused.
//
// What an owner leaving their seat owes is written with the write that takes
// it (`departing`), read before a delete can cascade. The space's Operator
// hears of any seat moving by the `tell_seats` effect (./seats-effects.ts).
import {
  about,
  type Bundle,
  type Comp,
  doomed,
  type Graph,
  mint,
  type Plugin,
  type Tx,
} from '@yaks/graph'
import { hook } from '@yaks/graph/plugin'
import { owe } from '@yaks/effects'
import { Refused } from '@yaks/graph/errors'
import { dead, TOMBSTONE } from '@yaks/graph/bundle'
import { after, each, together } from '@yaks/fp'
import { line } from '@yaks/query'
import { catalogMoves, detachedBindings } from '@yaks/connections/graph'
import { sharing } from '@yaks/connections/mcp'
import {
  type Notice,
  orphans,
  retirement,
  retiring,
} from '@yaks/connections/mcp-retirement'
import { type Host, spaceHost } from '@yaks/platform/host'
import { linkedAccounts } from '@yaks/chat/accounts'
import { mcpUnshared } from '@yaks/mail/letters'
import {
  decide as decideAppTransfer,
  type Request as AppTransfer,
} from './app-transfer.ts'
import {
  decide as decideDomainTransfer,
  type Request as DomainTransfer,
} from '@yaks/domains/transfer'
import { friendsPlugin } from './friend-relationship.ts'
import {
  countBuild,
  dayOf,
  NEWCOMER_BUILD,
  PER_BUILD,
} from '@yaks/billing/newcomer-builds'
import {
  sessionRow,
  type SessionSeed,
} from '@yaks/identity/browser-session-rows'
import { directorySeed, SEED_DIRECTORY } from './directory-seed.ts'
import { idOf } from '@yaks/platform/listing'
import { inside } from '@yaks/platform/directory-decisions'
import { testIs } from '@yaks/platform/bots'
import { LAST_OWNER } from '@yaks/platform/directory-space'
import type { Row } from '@yaks/platform/directory-row'
import { reclaimFiles } from '@yaks/blob/retirement-graph'
import { legacySeat, ownerSeats } from '@yaks/member/owner-seats'
import { PLATFORM_STORE, platformSpace } from '@yaks/platform/names'
import type { Options } from '@yaks/store/lent'
import { BOOK_BUILD, bookBuild } from './build-queue.ts'

type Own = { person: string; want?: string }

type NewcomerBuild = {
  source: string
  opening?: {
    arrived: NonNullable<Row['arrived']>
    newcomer: NonNullable<Row['newcomer']>
    session: SessionSeed
    site?: string
  }
}

// Open the capped space in the same transaction that admits the build. No
// person, session or space is written if either daily limit has been reached.
let openingBuild = (
  tx: Tx,
  person: string,
  opening: NonNullable<NewcomerBuild['opening']>,
  at: string,
) => {
  let row = {
    entity: { eid: person },
    person: {},
    arrived: opening.arrived,
    newcomer: opening.newcomer,
  }
  return after(inside(tx).owning(person, undefined, row), (home) => [
    row,
    sessionRow(opening.session, person),
    ...home.map((b) =>
      b.space
        ? {
          ...b,
          budget: { dollars: PER_BUILD, newcomer: true },
          starter: { dollars: 0 },
          visitor_build: { at },
          ...opening.site ? { preview: { site: opening.site, at } } : {},
        }
        : b
    ),
  ])
}

// The entities a batch deletes.
let killing = (bundles: Bundle[]) => [
  ...new Set(bundles.filter(dead).map((b) => b.entity.eid)),
]

type Sharing = { space: string; person: string; names: string[] }
type Connector = Sharing & { title: string; slug: string; email: string }
type OwnerSeat = { eid: string; space: string; person: string }

let ownersOf = (rows: Row[]): OwnerSeat[] =>
  rows.flatMap(({ entity, member }) =>
    member?.role == 'owner' && member.space && member.person
      ? [{
        eid: entity.eid,
        space: idOf(member.space),
        person: idOf(member.person),
      }]
      : []
  )

// Bind the original account before the earliest owner's seat can disappear.
let departures = (bundles: Bundle[], owners: OwnerSeat[], killed: string[]) => {
  let patches = new Map(bundles.map((b) => [b.entity.eid, b]))
  return owners.filter(({ eid, space, person }) => {
    let patch = patches.get(eid)
    let member = patch?.member as Row['member']
    return killed.includes(eid) || killed.includes(space) ||
      killed.includes(person) ||
      patch?.member === null ||
      !!member && (
          'role' in member && member.role != 'owner' ||
          'space' in member && (!member.space || idOf(member.space) != space) ||
          'person' in member &&
            (!member.person || idOf(member.person) != person)
        )
  })
}

// A space's lines without its departed owners, whose softphone sign-ins are
// owed their revocation.
let boundLines = (tx: Tx, owners: OwnerSeat[], killed: string[]) =>
  each(
    [...new Set(owners.map((s) => s.space))],
    [] as Bundle[],
    (out, space) =>
      after(
        together([
          tx.read(ownerSeats(space)),
          tx.read(line`.phone_line.space=${space}`),
          tx.read(
            line`.phone_login.seat=${
              owners.filter((s) => s.space == space).map((s) => s.eid)
            }`,
          ),
        ]),
        ([seats, numbers, logins]) => [
          ...out,
          ...numbers.flatMap((row) => {
            let from = (row.phone_line as Row['phone_line'])?.legacy_seat
            let legacy = from ?? legacySeat(seats)
            let to = owners.some((s) => s.eid == legacy) ? '' : legacy
            return from == to
              ? []
              : [{ entity: row.entity, phone_line: { legacy_seat: to } }]
          }),
          ...logins.map(({ entity }) => ({ entity, tombstone: {} })),
          // Permanent erasure leaves the line to its own release.
          ...numbers.length && !killed.includes(space)
            ? [{
              entity: { eid: mint() },
              softphone_revocation: {
                space,
                seats: owners.filter((s) => s.space == space).map((s) => s.eid),
              },
            }]
            : [],
        ],
      ),
  )

let sharingSeats = (tx: Tx, seats: Row[]) =>
  each(seats, [] as Sharing[], (out, { member: m }) => {
    if (m?.role != 'owner' || !m.space || !m.person) return out
    let space = idOf(m.space), person = idOf(m.person)
    return after(sharing(tx.read, person, space), (names) => {
      if (names.length) out.push({ space, person, names })
      return out
    })
  })

let addressing = (tx: Tx, servers: Sharing[]) => {
  if (!servers.length) return []
  let ids = [...new Set(servers.flatMap((s) => [s.space, s.person]))]
  return after(tx.get(ids, ['space', 'doc', 'email']), (rows: Row[]) => {
    let by = new Map(rows.map((r) => [r.entity.eid, r]))
    return servers.flatMap((s) => {
      let at = by.get(s.space), email = by.get(s.person)?.email?.address
      let slug = at?.space?.slug
      return slug && email
        ? [{ ...s, slug, email, title: at?.doc?.title || slug }]
        : []
    })
  })
}

let unshared = (tx: Tx, host: Host, before: Connector[], killed: Set<string>) =>
  each(
    before,
    [] as Notice[],
    (letters, { space, person, names, title, slug, email }) =>
      killed.has(space) ? letters : after(
        tx.read(line`.member.space=${space}&.member.person=${person}`),
        ([held]: Row[]) => {
          let seat = held?.member?.role ?? null
          if (seat == 'owner') return letters
          let address = spaceHost(host, slug)
          letters.push({
            ...mcpUnshared({ title, host: address }, names, seat, false),
            to: email,
            about: space,
          })
          return letters
        },
      ),
  )

let erasedMcp = (
  tx: Tx,
  graph: Graph,
  host: Host,
  killed: string[],
  connectors: Connector[],
  bundles: Bundle[],
) =>
  after(killed.length ? tx.get(killed, ['space']) : [], (rows) => {
    let spaces = rows.filter((b) => !!b.space).map((b) => b.entity.eid)
    if (!spaces.length) return []
    return after(tx.read(line`.mcp_server.space=${spaces}`), (rows) => {
      let servers = rows.map((b) => ({
        id: b.entity.eid,
        ...b.mcp_server as { owner: string; name: string; space: string },
      }))
      if (!servers.length) return []
      return after(doomed(tx, graph.vocab, killed), (gone) =>
        after(retirement(tx, servers, new Set(gone), bundles), (plans) => {
          let notices = connectors.filter((c) =>
            spaces.includes(c.space)
          ).map(
            ({ space, person, names, title, slug, email }) => {
              let selected = servers.filter((s) =>
                s.space == space && s.owner == person && names.includes(s.name)
              )
              let named = (kind: 'removed' | 'retained') =>
                selected.filter((s) =>
                  plans.some((p) => p.id == s.id && p[kind])
                )
                  .map((s) => s.name).sort()
              return {
                ...mcpUnshared(
                  { title, host: spaceHost(host, slug) },
                  names,
                  null,
                  {
                    removed: named('removed'),
                    retained: named('retained'),
                  },
                ),
                to: email,
                about: space,
              }
            },
          )
          return retiring(plans, notices)
        }))
    })
  })

/** What an owner leaving their seat owes: their softphone sign-ins revoked, and
 * a letter saying which MCP servers they shared stopped being shared. Both are
 * read before a delete can cascade. */
let departing = ({ store }: Options): Plugin => {
  let keys = ['member', '$delete', TOMBSTONE, '$retireMcp']
  let before = new WeakMap<
    object,
    { connectors: Connector[]; owners: OwnerSeat[] }
  >()
  let leaving = hook(keys, (bundles, tx, _err, context) => {
    if (!context?.transaction || store.name != PLATFORM_STORE) return bundles
    let at = context.transaction
    let graph = context.graph as Graph
    let candidates = bundles.filter((b) => b.$retireMcp).map((b) =>
      b.entity.eid
    )
    if (candidates.length && !context.trusted) {
      throw new Refused('only the platform collects orphaned MCP credentials')
    }
    let killed = killing(bundles)
    let touched = bundles.filter((b) => 'member' in b || dead(b))
      .map((b) => b.entity.eid)
    let direct = tx.get(touched, ['member'])
    let cascade = killed.length
      ? about(tx, graph.vocab, killed, ['member'])
      : []
    return after(together([direct, cascade]), ([direct, cascade]) => {
      let seats = [
        ...new Map([...direct, ...cascade].map((r) => [r.entity.eid, r]))
          .values(),
      ]
      let owners = departures(bundles, ownersOf(seats), killed)
      return after(
        together([
          after(sharingSeats(tx, seats), (servers) => addressing(tx, servers)),
          boundLines(tx, owners, killed),
        ]),
        ([connectors, lines]) =>
          after(
            together([
              erasedMcp(
                tx,
                graph,
                store.directory?.host ?? {},
                killed,
                connectors,
                bundles,
              ),
              candidates.length ? orphans(graph, tx, candidates) : [],
            ]),
            ([erased, abandoned]) => {
              before.set(at, { connectors, owners })
              return [
                ...bundles.filter((b) => !b.$retireMcp),
                ...lines,
                ...erased,
                ...retiring(abandoned),
              ]
            },
          ),
      )
    })
  })
  let commit = hook(keys, (applied, tx, _err, context) => {
    let at = context?.transaction
    let prior = at && before.get(at)
    if (!prior) return applied
    let killed = new Set(killing(applied))
    let spaces = [...new Set(prior.owners.map((s) => s.space))]
      .filter((space) => !killed.has(space))
    return after(
      together(
        spaces.map((space) =>
          tx.read(line`.member.space=${space}&.member.role=owner .limit=1`)
        ),
      ),
      (remaining) => {
        if (remaining.some((owners) => !owners.length)) {
          throw new Refused(LAST_OWNER)
        }
        return after(
          unshared(tx, store.directory?.host ?? {}, prior.connectors, killed),
          (letters) => {
            let [owed] = retiring([], letters)
            if (!owed) return applied
            return after(
              tx.patch([owed]),
              () =>
                after(
                  owe(tx, context, 'erase_mcp_credentials', owed.entity.eid),
                  () => applied,
                ),
            )
          },
        )
      },
    )
  })
  return {
    name: '@yaks/directory/seats',
    requests: ['$retireMcp'],
    admission: () => true,
    wants: (bundles) => {
      let killed = killing(bundles)
      return killed.length ? [{ about: killed, comps: ['member'] }] : []
    },
    hooks: { precondition: leaving, commit },
  }
}

let directSeat = (tx: Tx, { account }: Comp, user?: string) => {
  let id = String(account)
  return after(
    linkedAccounts(tx.read, user, [id]),
    (linked) =>
      after(
        inside(tx).seats(linked.get(id) ?? ''),
        (seats) => seats.some(({ space }) => !space.trashed),
      ),
  )
}

export let plugins = (_host: unknown, options: Options): Plugin[] => [
  detachedBindings(),
  catalogMoves(),
  {
    name: '@yaks/directory/build-queue',
    requests: [BOOK_BUILD],
    authorize: hook(
      [BOOK_BUILD],
      (bundles, tx, _err, context) =>
        each(bundles, [] as Bundle[], (out, b) => {
          if (!b[BOOK_BUILD]) return [...out, b]
          if (!context?.trusted || options.store.name != PLATFORM_STORE) {
            throw new Refused('only the platform schedules first builds')
          }
          let { interval } = b[BOOK_BUILD] as { interval?: number }
          return after(
            bookBuild(
              tx,
              b.entity.eid,
              (options.store.now ?? Date.now)(),
              interval,
            ),
            (wrote) => [...out, ...wrote],
          )
        }),
    ),
  },
  {
    name: '@yaks/directory',
    requests: ['$own', SEED_DIRECTORY],
    authorize: hook(['$own', SEED_DIRECTORY], (bundles, tx, _err, context) => {
      let seeds = bundles.some((b) => b[SEED_DIRECTORY])
      if (!seeds && !bundles.some((b) => b.$own)) return bundles
      if (!context?.trusted) {
        throw new Refused(
          seeds
            ? 'only the platform seeds its directory'
            : 'only the platform mints a person their own space',
        )
      }
      return each(
        bundles,
        [] as Bundle[],
        (out, b) => {
          if (b[SEED_DIRECTORY]) {
            return after(directorySeed(tx), (seed) => [...out, ...seed])
          }
          if (!b.$own) return [...out, b]
          let { person, want } = b.$own as Own
          return after(
            inside(tx).owning(person, want),
            (wrote) => [...out, ...wrote],
          )
        },
      )
    }),
  },
  {
    name: '@yaks/directory/newcomer-intake',
    requests: [NEWCOMER_BUILD],
    authorize: hook([NEWCOMER_BUILD], (bundles, tx, _err, context) => {
      if (!context?.trusted) {
        throw new Refused('only the platform counts newcomer builds')
      }
      let now = new Date((options.store.now ?? Date.now)())
      return each(bundles, [] as Bundle[], (out, b) => {
        if (!b[NEWCOMER_BUILD]) return [...out, b]
        let { source, opening } = b[NEWCOMER_BUILD] as NewcomerBuild
        let check = testIs({ newcomer: opening?.newcomer })
        let counted = countBuild(tx, dayOf(now), { source, check }, out)
        return after(counted, ({ admitted, rows }) =>
          after(
            admitted && opening
              ? openingBuild(tx, b.entity.eid, opening, now.toISOString())
              : [],
            (opened) => [...out, ...rows, ...opened],
          ))
      })
    }),
  },
  {
    name: '@yaks/directory/direct-intake',
    authorize: hook(['chat_dm'], (bundles, tx, _err, context) => {
      let chat = options.store.directory?.chat
      if (!context?.trusted || options.store.name != PLATFORM_STORE || !chat) {
        return bundles
      }
      return each(bundles, [] as Bundle[], (out, row) => {
        if (!row.chat_dm || row.$was?.chat_dm?.via !== null) {
          return [...out, row]
        }
        return after(
          chat.admit(
            tx,
            row,
            (options.store.now ?? Date.now)(),
            (dm) =>
              directSeat(
                tx,
                dm,
                chat.user(String(dm.via)),
              ),
          ),
          (queued) => queued ? [...out, queued] : out,
        )
      })
    }),
  },
  {
    name: '@yaks/directory/transfer',
    requests: ['$appTransfer', '$domainTransfer'],
    authorize: hook(
      ['$appTransfer', '$domainTransfer'],
      (bundles, tx, _err, context) => {
        return each(bundles, [] as Bundle[], (out, b) => {
          if (!b.$appTransfer && !b.$domainTransfer) return [...out, b]
          if (!context?.trusted) {
            throw new Refused('Use the transfer form or Updates.')
          }
          let changes = b.$domainTransfer
            ? decideDomainTransfer(
              tx,
              b.$domainTransfer as DomainTransfer,
              platformSpace,
            )
            : decideAppTransfer(tx, b.$appTransfer as AppTransfer)
          return after(changes, (rows) => [...out, ...rows])
        })
      },
    ),
  },
  friendsPlugin(),
  reclaimFiles(),
  departing(options),
  directoryIndex(),
]
