// The door a person's own connected number brings its texts through
// (./own-numbers.ts points the number's callback at it). The holder of the
// callback can claim any sender, so a text here is from an identity scoped to
// that line (`lineSender`), with no seat, never a person found by the phone
// it claims.
import type { Comp } from '@yaks/graph'
import { writes } from '@yaks/member'
import { type Arrival, echo, type Own } from '@yaks/phone'
import { lineSender, ticketIn } from '@yaks/phone/number-door'
import { isTestNumber } from '@yaks/platform/bots'
import type { Directory } from '@yaks/platform/directory-client'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Bundle } from '@yaks/graph'
import { line as q } from '@yaks/query'
import type { Meta } from '@yaks/store/meta'
import { CONNECTION } from './mod.ts'
import type { NumbersEnv, OwnNumbers } from './own-numbers.ts'

type Came = Arrival & { via: string }

/** What a host lends the door. */
export type OwnDoorHost<E extends NumbersEnv> = {
  numbers: Pick<OwnNumbers<E>, 'ticketed' | 'accountOn'>
  meta: (env: E) => Meta
  directory: (env: E) => Pick<Directory, 'at' | 'seats' | 'lined'>
  /** keep a text to an app's own number in that app */
  app: (
    env: E,
    at: { space: Space; app: App },
    arrival: Came,
    sender: string,
  ) => Promise<unknown>
  /** whether a space's Operator takes the texts that reach this number */
  inbound: (
    env: E,
    space: Space,
    line: Bundle,
    number: string,
  ) => Promise<boolean>
  /** bring a text to the space whose Operator takes the line's texts */
  space: (
    env: E,
    space: Space,
    arrival: Came,
    sender: string,
  ) => Promise<unknown>
  /** bring a text to whichever of `spaces` texted its sender from the line;
   * from anyone else it is the person's own and is not read */
  reply: (
    env: E,
    spaces: Space[],
    arrival: Came,
    sender: string,
  ) => Promise<unknown>
}

/**
 * `GET /<via>/<ticket>`: a text that reached a person's connected number, as
 * the callback of the provider lent as `via` sends it. A ticket the host did
 * not seal is the caller's own forgery or stale link, refused and not
 * reported. One the number sent itself (@yaks/phone `echo`) is not read, since
 * an answer would only repeat it. The provider is answered `ok`, which stops
 * it sending the text again.
 */
export let lineDoor = async <E extends NumbersEnv>(
  host: OwnDoorHost<E>,
  req: Request,
  env: E,
  via: string,
  own: Own,
): Promise<Response> => {
  let url = new URL(req.url)
  let held = await host.numbers.ticketed(env, ticketIn(url, via))
  if (!held?.connection) return new Response('not ours', { status: 403 })
  let ok = () =>
    new Response('ok', { headers: { 'content-type': 'text/plain' } })
  let [line] = await host.meta(env).query(
    q`.entity.eid=${held.connection}&.${CONNECTION}&*`,
    { live: true },
  )
  // A carrier may still hold the callback after revocation. Acknowledge it
  // without reading the text or creating a sender or conversation.
  if (!line) return ok()
  if (!held.number) return new Response('not ours', { status: 403 })
  // The person's own account holds the number, and says what it brought.
  let arrival = await own.called(
    url.searchParams,
    await host.numbers.accountOn(env, { line, via, own }, held.number) ??
      undefined,
  )
  let owner = String((line[CONNECTION] as Comp).owner ?? '')
  if (!arrival || echo(arrival) || !owner) return ok()
  if (held.number != arrival.to) {
    return new Response('not this line', { status: 403 })
  }
  let came = { ...arrival, via }
  let sender = lineSender(held.connection, arrival.to, arrival.from)
  // A sender on one of the fleet's numbers is a test account
  // (@yaks/platform/bots `NUMBERS`). Its row keeps no number, so it is
  // marked so as it is made.
  await host.meta(env).apply([{
    entity: { eid: sender },
    person: {},
    ...isTestNumber(arrival.from) ? { test: {} } : {},
  }])
  let dir = host.directory(env)
  // A connection is its own space's, or a person's, whose Operator may have
  // texted from any space they write in, their own first.
  let mine = await dir.at(owner)
  let spaces = mine
    ? [mine]
    : (await dir.seats(owner)).filter((s) => writes(s.role))
      .sort((a, b) => Number(!!b.own) - Number(!!a.own)).map((s) => s.space)
  // What comes to a number an app of those spaces holds is the office's to
  // read, not an Operator's to answer.
  let app = await dir.lined(arrival.to)
  if (app && spaces.some((s) => s.eid == app.space.eid)) {
    await host.app(env, app, came, sender)
    return ok()
  }
  for (let space of spaces.filter((s) => !s.trashed)) {
    if (await host.inbound(env, space, line, arrival.to)) {
      await host.space(env, space, came, sender)
      return ok()
    }
  }
  await host.reply(env, spaces, came, sender)
  return ok()
}
