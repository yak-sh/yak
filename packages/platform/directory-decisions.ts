// Decide which space a person lands in, over the caller's read or a write's transaction.
import type { Bundle, Tx } from '@yaks/graph'
import { after, together } from '@yaks/fp'
import { type Built, type Line, line, sub } from '@yaks/query'
import { christened, named } from '@yaks/persona/name'
import { platformSpace, SLUG } from './names.ts'
import { SPACE_ABOUT } from './directory-route.ts'
import { type Role, type Space } from './directory-types.ts'
import type { Row } from './directory-row.ts'
import { spaceOf } from './directory-space.ts'
import { addresses, slugOf, spaceHandle, unspaced } from './directory-names.ts'
import { idOf } from './listing.ts'

/** A person's place in a space: the space, what they are in it, the seat's
 * eid and whether it is their default space (`member.own`, {@link directory}'s
 * `own`). */
export type Seat = {
  space: Space
  role: Role
  seat: string
  own: boolean
}

// A person's seats and their spaces, or the same read bounded to named spaces.
export let seatMatch = (person: string, spaces?: string[]): Built => {
  if (spaces) {
    return line`(.member.person=${person}&.member.space=${spaces})|(.entity.eid=${spaces}&.space)`
  }
  let mine = line`.members_space.member.person=${person}`
  return line`(.member.person=${person})|(.space&${sub(mine)})`
}

// Which of a person's seats a line reads: those in `spaces`, else those of
// one `role`, else every one. A line may read more; `seatsOf` keeps these.
export type Seating = { spaces?: string[]; role?: Role }

/** Read the person's seats and their spaces during a write, including
 * sign-in (`seatsOf`), or only their seats in `spaces`. A write's own reads
 * bring back nothing a `.fields` path reaches, so one role's seats are read
 * among all of them. */
export let seatsLine = (person: string, { spaces }: Seating = {}): Built =>
  line`${sub(seatMatch(person, spaces))}&*`

/** A person's seats among the rows `seatsLine` read. */
export let seatsOf = (rows: Row[], person: string, role?: Role): Seat[] => {
  let seats = rows.filter((r) => r.member)
  let held = new Map(
    seats.filter((r) => idOf(r.member!.person) == person)
      .map((r) => [idOf(r.member!.space), r]),
  )
  return rows.flatMap((r) => {
    let seat = r.space && held.get(r.entity.eid)
    if (!seat || role && seat.member!.role != role) return []
    return [{
      space: spaceOf(r),
      role: seat.member!.role as Role,
      seat: seat.entity.eid,
      own: !!seat.member!.own,
    }]
  })
}

/** The space marked a person's own (`own`) among the rows `seatsLine`
 * read, if one is. */
export let ownOf = (rows: Row[], person: string): Space | undefined =>
  seatsOf(rows, person, 'owner')
    .find((s) => s.own && !platformSpace(s.space))?.space

type Answer<A> = A | Promise<A>

export type Decisions = {
  space: (slug: string) => Answer<Space | null>
  formerly: (slug: string) => Answer<Space | null>
  claimed: (slug: string, by?: string) => Answer<Bundle[]>
  seated: (person: string, role?: Role) => Answer<Seat[]>
  seatedIn: (person: string, spaces: string[], role?: Role) => Answer<Seat[]>
  seats: (person: string, role?: Role) => Answer<Seat[]>
  free: (base: string, n?: number, slug?: string) => Answer<string>
  minting: (
    person: string,
    slug: string,
    title: string,
    options?: { own?: boolean; operator?: string },
    seats?: Seat[],
  ) => Answer<{ eid: string; entities: Bundle[] }>
  owning: (person: string, want?: string, as?: Row) => Answer<Bundle[]>
  landing: (person: string, as?: Row, mint?: boolean) => Answer<Bundle[]>
}

/** What minting a person their space decides, over `read`: each answer is a
 * promise only when a read it took was one (@yaks/fp `after`). The
 * directory's client asks them over its own reads (`directoryRows`), and a
 * write's hook over the write's (`inside`). */
export let decisions = (
  read: (q: Line) => Row[] | Promise<Row[]>,
  seatQuery: (person: string, seating?: Seating) => Built = seatsLine,
  held: (q: Line) => Row[] | Promise<Row[]> | undefined = () => undefined,
): Decisions => {
  let one = (q: Line) => after(read(q), (rows) => rows[0])
  // Some of a person's seats: out of every seat of theirs where the reader
  // already holds them (a page that read them all ahead asks no more), else
  // read as `which` says.
  let seating = (person: string, which: Seating, role?: Role) =>
    after(
      held(seatQuery(person)) ?? read(seatQuery(person, which)),
      (rows) =>
        seatsOf(rows, person, role).filter((s) =>
          !which.spaces || which.spaces.includes(s.space.eid)
        ),
    )
  let claimOwn = (
    person: string,
    seats: Seat[],
    row?: Row,
    want?: string,
  ): Bundle[] | Promise<Bundle[]> => {
    if (!row || seats.some((s) => s.role == 'owner')) return []
    let chosen = !!want && SLUG.test(want) && !unspaced(want)
    return after(
      chosen ? self.space(want!) : null,
      (taken) =>
        after(
          chosen && !taken ? want! : self.free(slugOf(row)),
          (slug) =>
            after(
              self.minting(person, slug, slug, { own: true }, seats),
              (minted) => minted.entities,
            ),
        ),
    )
  }
  let self: Decisions = {
    // An empty query operand matches absence. A missing slug names no space.
    space: (slug: string) =>
      slug
        ? after(
          one(line`.space.slug=${slug}&${sub(SPACE_ABOUT)}`),
          (row) => row ? spaceOf(row) : null,
        )
        : null,
    // The space that left `slug` and still answers there.
    formerly: (slug: string) =>
      after(
        read(line`.former&.space&${sub(SPACE_ABOUT)}`),
        (rows) =>
          rows.map(spaceOf)
            .find((s) => s.slug != slug && s.slugs.includes(slug)) ?? null,
      ),
    claimed: (slug: string, by?: string) =>
      after(
        self.formerly(slug),
        (was): Bundle[] =>
          !was || was.eid == by ? [] : [{
            entity: { eid: was.eid },
            former: addresses(was.slugs.filter((s) => s != slug)),
          }],
      ),
    // A person's seats, or those of one `role`.
    seated: (person: string, role?: Role): Seat[] | Promise<Seat[]> =>
      !person ? [] : seating(person, { role }, role),
    // A person's seats in `spaces`, read by key.
    seatedIn: (
      person: string,
      spaces: string[],
      role?: Role,
    ): Seat[] | Promise<Seat[]> =>
      !person || !spaces.length ? [] : seating(person, { spaces }, role),
    seats: (person: string, role?: Role) =>
      after(
        self.seated(person, role),
        (seats) => seats.filter((s) => !platformSpace(s.space)),
      ),
    // The name itself, else numbered until nothing answers to it.
    free: (base: string, n = 2, slug = base): string | Promise<string> =>
      unspaced(slug) ? self.free(base, n + 1, `${base}${n}`) : after(
        self.space(slug),
        (taken) => taken ? self.free(base, n + 1, `${base}${n}`) : slug,
      ),
    // `operator` is the name its Operator was given (space_new `operator`),
    // else one is picked clear of the Operators they already reach.
    minting: (
      person: string,
      slug: string,
      title: string,
      { own = false, operator }: { own?: boolean; operator?: string } = {},
      seats?: Seat[],
    ) => {
      let eid = crypto.randomUUID()
      return after(
        together([
          self.claimed(slug),
          seats ?? self.seats(person),
          one(line`.entity.eid=${person}&?started`),
        ]),
        ([claims, seats, row]) => {
          let others = seats.map((s) => ({
            eid: s.space.eid,
            name: s.space.operator,
          }))
          let name = operator
            ? named(operator, others)
            : christened(eid, others)
          let first = !row?.started && !seats.some((s) => s.role == 'owner')
          return {
            eid,
            entities: [
              {
                entity: { eid: person },
                person: {},
                ...(first ? { started: { space: eid } } : {}),
              },
              {
                entity: { eid },
                doc: { title },
                space: { slug, store: spaceHandle(slug, eid) },
                operator: { name },
                ...(first ? {} : { starter: { dollars: 0 } }),
              },
              // Its eid chosen here too, not a `$seat` the store resolves: a
              // batch decided inside a write (`owning`) is past resolving one.
              {
                entity: { eid: crypto.randomUUID() },
                member: {
                  space: eid,
                  person,
                  role: 'owner',
                  ...(own ? { own } : {}),
                },
              },
              ...claims,
            ] as Bundle[],
          }
        },
      )
    },
    owning: (
      person: string,
      want?: string,
      as?: Row,
    ): Bundle[] | Promise<Bundle[]> =>
      after(
        together([self.seats(person), as ?? one(line`.entity.eid=${person}`)]),
        ([seats, row]) => claimOwn(person, seats, row, want),
      ),
    // A sign-in can say where an existing seat lands, or mint a new person's
    // space in the same transaction. Both use the seats already read here.
    // `mint` false is an app's sign-in (T-9173): an existing space still
    // lands, and nothing is minted.
    landing: (
      person: string,
      as?: Row,
      mint = true,
    ): Bundle[] | Promise<Bundle[]> =>
      after(self.seats(person), (seats) => {
        let own = seats.find((s) => s.role == 'owner' && s.own)?.space
        return own
          ? [{ entity: { eid: own.eid }, space: { slug: own.slug } }]
          : mint
          ? claimOwn(person, seats, as)
          : []
      }),
  }
  return self
}

/** The directory's decisions over a write's own transaction, for a hook
 * deciding inside it (directory-graph.ts, @yaks/identity/graph): its
 * reads are the write's, and it writes nothing itself. Over a synchronous
 * store they answer synchronously, so the write stays inside the transaction
 * its storage holds open only until the body returns (a Durable Object's
 * `transactionSync`). An `async` step here commits the write half way, and a
 * write that then lost its serving fence kept what it had done: a new
 * person's sign-in was spent by the try that lost, and refused the code on
 * the try that won (T-316). */
export let inside = (tx: Tx): Decisions =>
  decisions((q) => tx.read(q) as Row[] | Promise<Row[]>)
