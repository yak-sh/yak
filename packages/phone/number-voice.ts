// Who may use a held number's softphone sign-in, and which ways its calls go.
// A space's owner seats are the authority. The carrier keeps the passwords,
// and only the signed-in reveal page reads them.
import { token } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { derivedEid } from '@yaks/graph/identity'
import { line as q } from '@yaks/query'
import type { Login, PhoneLine, Voice, Ways } from './numbers.ts'
import { idOf, type Keeping } from './number-host.ts'

type LineRow = {
  number: string
  via: string
  space: string
  ordering?: string | null
  returned?: string | null
  legacy_seat?: string | null
}

/** Calls stopped both ways. */
export let SHUT: Ways = { in: false, out: false }

type Held = Pick<PhoneLine, 'eid' | 'number' | 'space' | 'via'>

// The carrier may accept createSubAccount after timing out and accepts
// duplicate usernames. Let its prior submission become visible first.
let SIP_WAIT = 120_000

let loginRows = (host: Keeping, eid: string) =>
  host.query(q`.phone_login.line=${eid}`)

export let claimVoice =
  (host: Keeping, line: string) => async (seat: string): Promise<boolean> => {
    let eid = derivedEid(`phone-login|${line}|${seat}`)
    let [[row], [held]] = await Promise.all([
      host.query(q`.entity.eid=${eid}&?phone_login`),
      host.query(
        q`.entity.eid=${line}&.phone_line&!phone_line.returned&!trashed`,
      ),
    ])
    let space = (held?.phone_line as LineRow | undefined)?.space
    if (!space) return false
    let owners = await host.seats(idOf(space))
    if (!owners.some((r) => r.entity.eid == seat)) return false
    let attempted = (row?.phone_login as { attempted?: string } | undefined)
      ?.attempted
    let now = host.clock?.now() ?? Date.now()
    if (attempted && now - Date.parse(attempted) < SIP_WAIT) return false
    try {
      await host.stamp({
        entities: [{
          entity: { eid },
          $was: { phone_login: { attempted: token(attempted ?? null) } },
          phone_login: { line, seat, attempted: new Date(now).toISOString() },
        }],
      })
      return true
    } catch (error) {
      if (error instanceof Stale) return false
      throw error
    }
  }

let policy = async (host: Keeping, line: Held, ways: Ways): Promise<Voice> => {
  let [owners, [held], requested] = await Promise.all([
    host.seats(line.space),
    host.query(q`.entity.eid=${line.eid}&?phone_line&?trashed`),
    loginRows(host, line.eid),
  ])
  let row = held?.phone_line as LineRow | undefined
  if (!row || row.ordering || row.returned || held.trashed) {
    ways = SHUT
  }
  return {
    ...ways,
    seats: owners.map((r) => r.entity.eid),
    requested: requested.map((r) =>
      idOf((r.phone_login as { seat: string }).seat)
    ),
    legacy: row?.legacy_seat ?? owners[0]?.entity.eid ?? '',
  }
}

export let syncVoice = async (
  host: Keeping,
  line: Held,
  ways: Ways,
  revoked?: string[],
): Promise<void> => {
  let allow = (await host.phone(line.via))?.numbers?.().allow
  if (!allow) return
  await allow(
    line.number,
    { ...await policy(host, line, ways), revoked },
    claimVoice(host, line.eid),
  )
}

let seatOf = async (host: Keeping, space: string, person: string) =>
  (await host.seats(space)).find((r) =>
    idOf((r.member as { person: string }).person) == person
  )?.entity.eid

let sameVoice = (a: Voice, b: Voice) =>
  a.in == b.in && a.out == b.out && a.legacy == b.legacy &&
  a.seats.toSorted().join() == b.seats.toSorted().join() &&
  a.requested?.toSorted().join() == b.requested?.toSorted().join()

export let revealVoice = async (
  host: Keeping,
  line: PhoneLine,
  person: string,
): Promise<Login | null> => {
  let numbers = (await host.phone(line.via))?.numbers?.()
  let login = numbers?.login
  if (!line.voice || !login) return null
  let ways = () => host.ways(line.space, new Date())
  let voice = await policy(host, line, await ways())
  let seat = await seatOf(host, line.space, person)
  let open = (v: Voice) => v.in && (!numbers?.outboundOnly || v.out)
  if (!seat || !open(voice) || !voice.seats.includes(seat)) return null
  await boundLegacy(host, line, voice)
  let eid = derivedEid(`phone-login|${line.eid}|${seat}`)
  await host.stamp({
    entities: [{
      entity: { eid },
      phone_login: { line: line.eid, seat },
    }],
  })
  let current = async () => await policy(host, line, await ways())
  let canReveal = (v: Voice) =>
    open(v) && v.seats.includes(seat) && v.requested?.includes(seat)
  voice = await current()
  if (!canReveal(voice)) return null
  let latest = voice
  let signed: Login
  try {
    signed = await login(line.number, seat, voice, claimVoice(host, line.eid))
  } finally {
    // A seat or line can be taken away while the carrier is answering.
    latest = await current()
    if (!sameVoice(voice, latest)) await syncVoice(host, line, latest)
  }
  return canReveal(latest) ? signed : null
}

let boundLegacy = async (host: Keeping, line: PhoneLine, voice: Voice) => {
  if (line.legacySeat != null || !voice.legacy) return
  try {
    await host.stamp({
      entities: [{
        entity: { eid: line.eid },
        phone_line: { legacy_seat: voice.legacy },
        $was: { phone_line: { legacy_seat: null } },
      }],
    })
  } catch (error) {
    let [held] = await host.query(q`.entity.eid=${line.eid}&?phone_line`)
    if (
      (held?.phone_line as LineRow | undefined)?.legacy_seat != voice.legacy
    ) {
      throw error
    }
  }
}

/** Apply an owner departure to every line in that space, then fail if any line
 * did. The hourly meter converges what never finishes. */
export let ownersLeft = async (
  host: Keeping,
  space: string,
  seats: string[],
): Promise<void> => {
  let home = await host.directory.at(space)
  // Permanent erasure leaves the carrier release job in charge of this line.
  if (!home) return
  let rows = await host.query(
    q`.phone_line.space=${space}&!phone_line.returned&?trashed`,
  )
  if (!rows.length) return
  let open = await host.ways(space, new Date())
  let failed: unknown[] = []
  for (let row of rows) {
    let l = row.phone_line as LineRow | undefined
    if (!l) continue
    await syncVoice(
      host,
      { ...l, eid: row.entity.eid, space: idOf(l.space) },
      row.trashed ? SHUT : open,
      seats,
    ).catch((e) => failed.push(e))
  }
  if (failed.length) throw failed[0]
}
