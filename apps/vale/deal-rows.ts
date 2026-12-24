// Deals and the heroes' replies as the store's rows, read into what the rules
// weigh (stock.ts), and the rules asked of a deal nobody has written yet. The
// page counts the rows it watches (deals.ts); the worker asks before a
// villager's turn writes one (worker.js), so both reach the same answer.
import { maker, writer } from './chat.ts'
import { comp, str } from './bundle.ts'
import type { Bundle } from './net.ts'
import { type Giver, GIVERS } from './quests.ts'
import { type Deal, ledger, type Reply } from './stock.ts'
import { eidOf } from './villager-id.ts'

export let atOf = (b: Bundle) => Date.parse(str(comp(b, 'created').at)) || 0

// Whether the store has taken a row: it names who wrote it.
// A deal made in a visitor's talk names nobody, and says only which villager
// made it.
export let stamped = (b: Bundle) =>
  !!(maker(b) || str(comp(b, 'deal').speaker)) && !!atOf(b)

// `speaker` names the villager whose own turn made the row, which the store
// says and the rules ask (stock.ts).
export let dealOf = (b: Bundle): Deal => {
  let d = comp(b, 'deal'), villager = str(d.villager)
  return {
    eid: b.entity.eid,
    villager,
    player: str(d.player),
    give: str(d.give),
    take: str(d.take),
    by: writer(b),
    speaker: str(d.speaker),
    at: atOf(b),
  }
}

export let replyOf =
  (did: Reply['did'], whose: (b: Bundle) => string) => (b: Bundle): Reply => {
    let r = comp(b, did)
    return {
      eid: b.entity.eid,
      deal: str(r.deal),
      player: str(r.player),
      did,
      by: whose(b),
      at: atOf(b),
    }
  }

/** What a villager's turn asks to write: `give`, `offer` or `post`. */
export type Asked = {
  villager: string
  player?: string
  give: string
  take?: string
}

/** The people of the land a villager's row is in, each by their row. */
export let landOf = (villager: string): Map<string, Giver> => {
  let level = GIVERS.find((g) => eidOf(g.id) == villager)?.level
  return new Map(
    GIVERS.filter((g) => g.level == level).map((g) => [eidOf(g.id), g]),
  )
}

/** Why a deal would not count if the villager made it now, or null for one
 * that stands. `rows` are the land's deals and the replies to them, `heroes`
 * the rows of the heroes these name, and `by` whoever is talking. */
export let whyNot = (
  asked: Asked,
  rows: Bundle[],
  heroes: Bundle[],
  by: string,
  now: number,
): string | null => {
  let land = landOf(asked.villager), player = asked.player ?? ''
  if (!land.size) return 'villager is your own id, as you were told it'
  let made = new Map(heroes.map((b) => [b.entity.eid, maker(b)]))
  if (player && !made.has(player)) {
    return "player is the hero's id, as it stands beside their name"
  }
  let kept = rows.filter(stamped)
  let deal: Deal = {
    eid: 'asked',
    villager: asked.villager,
    player,
    give: asked.give,
    take: asked.take ?? '',
    by,
    speaker: asked.villager,
    at: now,
  }
  let replies = (['agreed', 'handed', 'declined'] as const).flatMap((did) =>
    kept.filter((b) => b[did]).map(replyOf(did, maker))
  )
  return ledger(
    land,
    [...kept.filter((b) => b.deal).map(dealOf), deal],
    replies,
    (hero) => made.get(hero) || null,
    now,
  ).get(asked.villager)!.why.get(deal.eid) ?? null
}
