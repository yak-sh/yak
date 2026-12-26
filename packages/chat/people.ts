// Who a chat account is here: the person who linked it, or the guest it speaks
// as until someone does, and writing to that person alone.
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { line } from '@yaks/query'
import { linkedAccounts } from './accounts.ts'
import type { ChatHost } from './host.ts'
import type { Platform, Present } from './mod.ts'
import { calling, comp, CONNECTION, platformBot, speaker } from './speaking.ts'

/** The accounts a person linked on one platform, and the integration they link
 * another with. */
export type OwnLink = {
  platform: string
  integration: string
  accounts: string[]
}

/** The person here whose `platform.user` account is `id`, if one linked it:
 * a connection they hold. The account is personal (@yaks/connections
 * `Integration.personal`), so connecting it from a space's settings makes it
 * the person's own, never the space's. */
export let linked = async (
  host: ChatHost,
  platform: Platform,
  id: string,
): Promise<string | undefined> =>
  (await linkedAll(host, platform, [id])).get(id)

/** {@link linked} for many accounts at once, in one read of their
 * connections: those linked here, each to its person. */
export let linkedAll = (
  host: ChatHost,
  platform: Platform,
  ids: string[],
): Promise<Map<string, string>> =>
  Promise.resolve(linkedAccounts(host.read, platform.user, ids))

/** Where the Operator of a space writes to one of its people alone on a
 * platform: the platform (`via`), the space's connection whose bot speaks
 * for it there, and the person's account there. */
export type Direct = { via: string; connection: string; account: string }

/** Where `space`'s Operator writes to `person` directly on `via`
 * ({@link Direct}): the account linked to them there, the other way round
 * from {@link linkedAll} (one they hold, or one `space` holds while they are
 * its only owner), and the bot of a connection `space` holds there, its own
 * or the host's own. None when the platform writes to no one directly, or
 * either is missing. */
export let directTo = async (
  host: ChatHost,
  via: string,
  space: string,
  person: string,
): Promise<Direct | undefined> => {
  let p = host.platforms.get(via)
  if (!p?.direct || !p.user) return undefined
  let { installed } = await host.connections()
  let chats = new Set(
    (await installed()).filter((i) => i.chat == via)
      .map((i) => i.name),
  )
  let rows = await host.read(line`.${CONNECTION}.owner=${[
    person,
    space,
  ]}&.secret.value&*`)
  let bot = rows.find((b) =>
    comp(b, CONNECTION).owner == space &&
    chats.has(String(comp(b, CONNECTION).integration))
  )
  let accounts = rows.filter((b) =>
    comp(b, CONNECTION).integration == p.user && comp(b, CONNECTION).account
  )
  let theirs = async () => {
    let dir = await host.directory()
    let s = await dir.at(space)
    let owners = s ? await dir.owners(s) : []
    return owners.length == 1 && owners[0] == person
  }
  let mine = accounts.find((b) => comp(b, CONNECTION).owner == person) ??
    (accounts.length && await theirs() ? accounts[0] : undefined)
  if (!bot || !mine) return undefined
  return {
    via,
    connection: bot.entity.eid,
    account: String(comp(mine, CONNECTION).account),
  }
}

/** Say `text` to the person at `to` alone, through the bot that speaks for
 * its connection, cut to what one message there may carry. Refused as the
 * platform refuses it (@yaks/chat `Unreachable`, `Unsent`). */
export let sayDirect = async (
  host: ChatHost,
  to: Direct,
  text: string,
): Promise<unknown> => {
  let p = host.platforms.get(to.via)
  if (!p?.direct) throw new Error(`${to.via} writes to no one directly`)
  let said = text.length > p.limit ? text.slice(0, p.limit - 1) + '…' : text
  return p.direct(
    await speaker(host, p, to.connection),
    to.account,
    said,
    calling(host),
  )
}

/** Who a platform says is about, kept as the whereabouts of each linked to a
 * person here; anyone else is nobody we know. */
export let present = async (
  host: ChatHost,
  platform: Platform,
  all: Present[],
) => {
  let status = new Map(all.map((p) => [p.account, p.status]))
  let people = await linkedAll(host, platform, [...status.keys()])
  if (!people.size) return
  for (let [account, person] of people) {
    await host.present({
      person,
      channel: platform.name,
      state: status.get(account)!,
    })
  }
}

/** The person's own accounts on each platform whose bot the host keeps, as
 * Profile shows them (side.ts `personRows`, `chatLink`): the platform, the
 * integration a person links their account there with, and the names of
 * those they linked, which tell every space's Operator it is them
 * ({@link linked}). `rows` are the connections the person connected as
 * themselves (directory.ts `ownConnections`). */
export let ownLinks = async (
  host: ChatHost,
  rows: Bundle[],
): Promise<OwnLink[]> => {
  let all = await Promise.all(
    [...host.platforms.values()].map(async (p) =>
      p.user && await platformBot(host, p.name)
        ? [{
          platform: p.title,
          integration: p.user,
          accounts: rows.filter((b) =>
            comp(b, CONNECTION).integration == p.user
          ).map((b) =>
            String(comp(b, CONNECTION).title ?? comp(b, CONNECTION).account)
          ),
        }]
        : []
    ),
  )
  return all.flat()
}

/** The guest a chat account `id` on `via` speaks as while linked to nobody
 * ({@link guestOf}). */
export let guestId = (via: string, id: string): string =>
  derivedEid(`chatted|${via}|${id}`)

/** The guest who speaks as `id` on `via`: a person with no seat and no
 * address, minted the first time they speak, as a stranger's number is; or who
 * stands for a group text's thread. */
export let guestOf = async (
  host: ChatHost,
  via: string,
  id: string,
): Promise<string> => {
  let person = guestId(via, id)
  let [had] = await host.read(line`.entity.eid=${person}&.person`)
  if (!had) {
    await host.apply([{ entity: { eid: person }, person: {} }])
  }
  return person
}
