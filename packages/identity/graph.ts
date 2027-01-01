// A sign-in code asked for and guessed at in one trip to the directory
// (T-148704): the store reads the address's rows and decides in the write's
// own transaction, by signin.ts's rules (`asked`, `guessed`), where the
// gateway used to read them, decide, and write in a second trip.
//
// An ask is the new `signin` row itself: it is written, beside the burial of
// the rows fallen out of the hour, unless the address has had its letters,
// and the answer says which. A guess is the request `$guess{email | phone,
// code, via, from}`: it becomes a try off every open code, and for a typed
// code a `signin_miss` counting it against the address and the network it
// came from (signin.ts `barred`), or the
// burial of every row when it opens one, beside whoever it signs in, stamped
// as signed in (signin.ts `stamped`), and the space they land on, said as it
// stands (`landing`). An arrival is the request
// `$arrive{email, via}`: an address another provider vouched for (oidc.ts),
// which signs in whoever wears it just as a guess that opened would.
//
// Taking a sign-in address off a person is `$removeAddress`, written beside the
// letters that tell the addresses that remain, and putting it back is
// `$restoreAddress` (./addresses.ts).
//
// All of these are the platform's alone. A `signin` is wholly server-stamped,
// so an ask from anywhere else is refused at admission before it gets here,
// and a guess or an arrival is refused here unless the write is trusted.
//
// The work is the `authorize` hook's, which runs inside the transaction
// before every precondition: the rows it buries are then read while they
// stand by the hooks that ask what a delete takes (graph.ts's serving fence,
// pages-graph.ts `quietened`), and its counts are checked by the core's
// `$was` like any caller's.
import { type Line, line } from '@yaks/query'
import { suppliedName } from '@yaks/member/person-naming'
import type { Bundle, Plugin, Tx } from '@yaks/graph'
import { hook } from '@yaks/graph/plugin'
import { Refused } from '@yaks/graph/errors'
import { after, each } from '@yaks/fp'
import type { Options } from '@yaks/store/lent'
import {
  type Arrival,
  arriving,
  asked,
  barred,
  guessed,
  type Miss,
  missed,
  missesFrom,
  missLine,
  type Person,
  personLine,
  sentFrom,
  type Signin,
  signinLine,
  stamped,
  type Via,
} from './signin-rules.ts'
import {
  earlierLine,
  removedOf,
  type Removing,
  removing,
  restoring,
  wornLine,
} from './addresses.ts'
import { CONSENT } from './consent.ts'
import { keyed } from '@yaks/key'
import { agreeing } from '@yaks/phone/consent-rows'
import { consentEid } from '@yaks/phone'
import { idOf } from '@yaks/platform/listing'
import { inside } from '@yaks/platform/directory-decisions'
import { newcomerIs, type Row } from '@yaks/platform/directory-row'
import { claiming, claimLine, viasOf } from './attribution.ts'
import { ended, sessionRow, type SessionSeed } from './browser-session-rows.ts'

let texts = agreeing(CONSENT)

type Guess = {
  browser?: string
  session?: SessionSeed
  email?: string
  phone?: string
  code: string
  via?: Via
  newcomer?: string
  person?: string
  space?: string
  legacy?: boolean
  source?: string
  from?: string
  arrived?: Arrival['arrived']
  app?: boolean
}

// How somebody arrives, by a guess that opened or by an `$arrive`.
type Arriving =
  & Pick<Guess, 'newcomer' | 'via' | 'session' | 'arrived' | 'app'>
  & {
    name?: string
    letter?: string
  }

// Every wrong guess a line reads: an address's, or a network's (signin.ts
// `barred`).
let misses = (tx: Tx, filter: Line) =>
  after(
    tx.read(filter),
    (found) => found.filter((r) => r.signin_miss) as unknown as Miss[],
  )

// The wrong guesses a typed code is held to: its address's, and those typed
// from its network (`here`), which a request from inside has none of.
let seen = (tx: Tx, address: string, from?: string) =>
  after(
    misses(tx, missLine(address)),
    (ms) =>
      after(from ? misses(tx, missesFrom(from)) : [], (here) => ({
        misses: ms,
        here,
      })),
  )

// Every row a line reads: an address's codes', or a visitor's asks'.
let rows = (tx: Tx, filter: Line) =>
  after(
    tx.read(filter),
    (found) => found.filter((r) => r.signin) as unknown as Signin[],
  )

let addressOf = (s: { email?: string; phone?: string }) =>
  s.email ?? s.phone ?? ''

// Who signs in at an address: its person, else this browser's newcomer,
// else somebody new. Reusing a newcomer cancels every browser credential in
// the same transaction that attaches the verified address (T-839); whoever
// held a copy must not inherit the account (T-770). The proof boundary first
// revokes credentials held outside the directory (./signin-door.ts `arrivingOn`).
// Their sign-in stamp and own space are answered beside them in this trip.
let arrival = (
  tx: Tx,
  address: string,
  eid: string,
  at: string,
  { newcomer, via = 'code', session, name, arrived, letter, app }: Arriving,
): Bundle[] | Promise<Bundle[]> =>
  after(tx.read(personLine(address, !!arrived || !!letter)), ([found]) =>
    after(
      newcomer ? tx.read(line`.entity.eid=${newcomer}`) : [],
      ([row]) => {
        let who = found as Person | undefined
        let handed = newcomerIs(row as Row | undefined)
        let taken = !who && handed
        // A provider that vouched for the address (oidc.ts) may say a name.
        let vouched = via == 'code' || via == 'link' || via == 'passkey'
          ? null
          : via
        let said = vouched && suppliedName(name)
        let person = {
          ...arriving(
            address,
            said || undefined,
            who,
            taken ? row.entity.eid : eid,
            vouched && said ? vouched : 'fallback',
          ),
          signed_in: stamped(who?.signed_in, at, via),
          ...arrived && !newcomer && !who?.signed_in && !who?.arrived
            ? { arrived }
            : {},
        }
        return after(
          letter && !who?.signed_in && !who?.arrived
            ? tx.get([letter], ['signup_source'])
            : [],
          ([proof]) =>
            after(
              taken ? ending(tx, person.entity.eid) : [],
              (cancelled) =>
                after(
                  inside(tx).landing(
                    person.entity.eid,
                    handed
                      ? undefined
                      : { ...who, ...person } as unknown as Row,
                    !app,
                  ),
                  (home) =>
                    after(
                      session ? claims(tx, session, person.entity.eid) : [],
                      (claim) => [
                        proof?.signup_source
                          ? { ...person, signup_source: proof.signup_source }
                          : person,
                        ...session
                          ? [sessionRow(session, person.entity.eid)]
                          : [],
                        ...home,
                        ...cancelled,
                        ...claim,
                      ],
                    ),
                ),
            ),
        )
      },
    ))

// The browser signing in made the person's in the sign-in's own write, so a
// guest write registered before it or after it finds them (T-11088).
let claims = (tx: Tx, session: SessionSeed, person: string) => {
  let vias = viasOf(session)
  return after(
    tx.read(claimLine(vias)),
    (found) => claiming(vias, found, person),
  )
}

let ending = (tx: Tx, person: string) =>
  after(
    tx.read(line`.browser_session.person=${person}&!cancelled`),
    (rows) =>
      ended(
        person,
        (rows as Row[]).map((row) => ({
          ...row.browser_session!,
          eid: row.entity.eid,
          person,
          via: idOf(row.browser_session!.via),
        })),
      ),
  )

// An ask is a new code: a `signin` carrying one.
let asking = (b: Bundle) => !!(b.signin as { code?: string } | undefined)?.code

// A request only the platform makes.
let ours = (b: Bundle) =>
  !!b.$guess || !!b.$arrive || '$signinMail' in b || !!b.$removeAddress ||
  !!b.$restoreAddress

// A person as their addresses are read: their row, and their earlier ones.
let wearing = (tx: Tx, person: string) =>
  after(
    tx.read(wornLine(person)),
    ([row]) =>
      after(tx.read(earlierLine(person)), (earlier) => ({ row, earlier })),
  )

// A number newly on a person is dated, so what was texted with it before is
// known to be an earlier holder's (./sent.ts `numberSince`).
let dated = hook(['phone'], (bundles, tx, _err, context) => {
  let numberOf = (b?: Bundle) =>
    (b?.phone as { number?: string } | null | undefined)?.number
  let some = bundles.filter(numberOf)
  if (!some.length || context?.stamp === false) return bundles
  return after(
    tx.get(some.map((b) => b.entity.eid), ['person', 'phone']),
    (rows) => {
      let held = new Map(rows.map((r) => [r.entity.eid, r]))
      let at = context?.now?.() ?? new Date().toISOString()
      return bundles.map((b) => {
        let was = held.get(b.entity.eid), number = numberOf(b)
        return number && (b.person || was?.person) && numberOf(was) != number
          ? { ...b, phone: { ...b.phone as object, at } }
          : b
      })
    },
  )
})

export let plugins = (_host: unknown, options: Options): Plugin[] => [{
  name: '@yaks/identity/numbers',
  hooks: { precondition: dated },
}, {
  name: '@yaks/identity',
  requests: [
    '$guess',
    '$arrive',
    '$signinMail',
    '$removeAddress',
    '$restoreAddress',
  ],
  authorize: hook(
    [
      'signin',
      '$guess',
      '$arrive',
      '$signinMail',
      '$removeAddress',
      '$restoreAddress',
    ],
    (bundles, tx, _err, context) => {
      if (
        !bundles.some((b) => ours(b) || asking(b))
      ) {
        return bundles
      }
      if (
        bundles.some(ours) &&
        !context?.trusted
      ) {
        throw new Refused('only the platform signs anybody in')
      }
      let now = (options.store.now ?? Date.now)()
      let decide = (b: Bundle): Bundle[] | Promise<Bundle[]> => {
        let mail = b.$signinMail as { letters?: Bundle[] } | undefined
        if (
          '$signinMail' in b && (!asking(b) || !Array.isArray(mail?.letters))
        ) {
          throw new Refused('sign-in mail needs a new code and letter rows')
        }
        // An address another provider vouched for (oidc.ts): whoever wears it
        // arrives as a code that opened would have them, with no code spent.
        if (b.$arrive) {
          let a = b.$arrive as Arriving & { email: string }
          return after(
            arrival(tx, a.email, b.entity.eid, new Date(now).toISOString(), a),
            ([who, ...home]) => [{ ...who, $alias: b.$alias }, ...home],
          )
        }
        if (b.$removeAddress) {
          let r = b.$removeAddress as Removing & { letters: Bundle[] }
          return after(
            wearing(tx, r.person),
            ({ row, earlier }) =>
              after(rows(tx, signinLine(r.address)), (codes) => [
                ...removing(r, row, earlier, codes),
                ...r.letters,
              ]),
          )
        }
        if (b.$restoreAddress) {
          let r = b.$restoreAddress as { removed: string; by: string }
          return after(tx.get([r.removed], ['signin_removed']), ([kept]) => {
            let removed = removedOf(kept)
            if (!removed) {
              return restoring(r.removed, null, r.by, undefined, [], [], now)
            }
            return after(
              wearing(tx, removed.person),
              ({ row, earlier }) =>
                after(
                  tx.read(personLine(removed.email ?? removed.phone ?? '')),
                  (holders) =>
                    restoring(
                      r.removed,
                      removed,
                      r.by,
                      row,
                      earlier,
                      holders,
                      now,
                    ),
                ),
            )
          })
        }
        if (b.$guess) {
          let g = b.$guess as Guess
          let address = addressOf(g)
          let consent = () =>
            after(tx.read(personLine(address)), (holders) => {
              if (holders.some((r) => r.entity.eid != g.person)) {
                throw new Refused(
                  'That contact belongs to another account. Sign in with it to use that account.',
                )
              }
              if (g.email) {
                // The address it replaces still signs them in (T-11508).
                return after(tx.get([g.person!], ['email']), ([before]) => {
                  let was = (before as Row | undefined)?.email?.address
                  return [
                    {
                      entity: { eid: g.person! },
                      email: { address },
                      $alias: b.$alias,
                    },
                    ...was && was != address
                      ? [keyed('signin_email', g.person!, was)]
                      : [],
                  ]
                })
              }
              return after(
                tx.read(line`.entity.eid=${consentEid(g.person!)}`),
                ([before]) => {
                  let welcome = !holders.length || !before?.sms_consent
                  return texts(
                    g.person!,
                    address,
                    true,
                    new Date(now).toISOString(),
                    g.space,
                  ).map((row) =>
                    row.phone ? { ...row, $alias: b.$alias } : {
                      ...row,
                      ...(welcome ? { $alias: '$welcome' } : {}),
                      sms_consent: {
                        ...row.sms_consent as object,
                        source: g.source ?? null,
                      },
                    }
                  )
                },
              )
            })
          // A typed code is also held to the wrong guesses of its address and
          // of its network (`barred`); a letter's link opens its own code
          // from anywhere.
          let typed = g.via != 'link'
          let decide = () =>
            after(
              rows(tx, signinLine(address)),
              (all) =>
                after(typed ? seen(tx, address, g.from) : null, (held) => {
                  if (
                    held && barred(held.misses, held.here, g.browser, now)
                  ) return []
                  let scoped = all.filter((r) =>
                    r.signin.person == g.person &&
                    (r.signin.space == g.space ||
                      typed && g.legacy && !g.person && !r.signin.space) &&
                    (typed
                      ? !r.signin.browser || r.signin.browser == g.browser
                      : r.signin.code == g.code)
                  )
                  let { writes: tried, matches } = guessed(scoped, g.code, now)
                  let opened = matches.length > 0
                  let wrote = held && tried.length
                    ? [
                      ...tried,
                      ...missed(held, address, g, now, opened),
                    ]
                    : tried
                  if (!opened) return wrote
                  if (g.person) {
                    return after(consent(), (agreed) => [...wrote, ...agreed])
                  }
                  // A typed code can coincide with another code at the same
                  // address. Both sign in as before, with no source inferred.
                  let letter = matches.length == 1 && matches[0].signin.letter
                  return after(
                    arrival(
                      tx,
                      address,
                      b.entity.eid,
                      new Date(now).toISOString(),
                      { ...g, letter: letter ? idOf(letter) : undefined },
                    ),
                    (
                      [who, ...home],
                    ) => [...wrote, { ...who, $alias: b.$alias }, ...home],
                  )
                }),
            )
          return g.person && g.phone
            ? after(
              tx.read(personLine(address)),
              (held) =>
                held.some((r) => r.entity.eid == g.person)
                  ? consent()
                  : decide(),
            )
            : decide()
        }

        if (asking(b)) {
          let { $signinMail, ...code } = b
          let s = code.signin as Signin['signin']
          return after(
            rows(tx, signinLine(addressOf(s))),
            (all) =>
              after(
                s.from ? rows(tx, sentFrom(s.from)) : [],
                (sent) => {
                  let kept = asked(code, all, now, sent)
                  return $signinMail && mail?.letters && kept.includes(code)
                    ? [...kept, ...mail.letters]
                    : kept
                },
              ),
          )
        }
        return [b]
      }
      // One bundle at a time, so a synchronous store stays synchronous.
      return each(
        bundles,
        [] as Bundle[],
        (out, b) => after(decide(b), (wrote) => [...out, ...wrote]),
      )
    },
  ),
}]
