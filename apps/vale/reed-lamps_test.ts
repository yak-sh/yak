import { fits } from '@yaks/voxel/walker'
import { placeOf } from './area.ts'
import { DAY, spellStart } from './day.ts'
import { seedDesigns } from './designs_fixture.ts'
import { nodesOf } from './gather.ts'
import { herdOf } from './herd.ts'
import { homesOf } from './homes.ts'
import { lifeOf } from './lives.ts'
import { GIVERS, QUESTS } from './quests.ts'
import {
  FISH_DEPART,
  FISH_RETURN,
  fishers,
  fishingPhase,
  fishRoute,
  reedPath,
  reedPosts,
} from './reed-lamps.ts'
import { fallOf, reedClear, reedPack } from './rules.ts'
import { footing, sheltered } from './sim.ts'
import { groundAt, vale } from './terrain.ts'
import { visitOf } from './visit.ts'
import { roadLink } from './ways.ts'
import { where } from './villagers.ts'
import { walk } from './walk.ts'

const ok = (yes: unknown, what: string) => {
  if (!yes) throw Error(what)
}
seedDesigns()
const land = 'reedmarsh', pack = reedPack(homesOf(land))
const epoch = Date.UTC(2026, 11, 31)
const at = (day: number) => (spellStart(640) + DAY * day) * 1000

test('shared Reedmarsh falls: active, partial, clear, late join, respawn and repeat', async ({ store }) => {
  ok(
    pack.length === 3,
    'the woods pack must contain three wolves; not the southeast pack',
  )
  const respawn = pack[0].respawn! * 1000
  const put = async (h: typeof pack[number], at: number) => {
    await store.apply([{
      entity: { eid: crypto.randomUUID() },
      slain: {
        creature: h.eid,
        beast: h.beast,
        by: crypto.randomUUID(),
        at,
        xp: 1,
      },
      place: placeOf(...h.home),
    }])
  }
  const read = async (at: number) => {
    const { result } = await store.query('.slain&.place.level=reedmarsh&*')
    const falls = new Map<string, { at: number }[]>()
    for (const { slain: s } of result) {
      falls.set(s.creature, [...falls.get(s.creature) ?? [], { at: s.at }])
    }
    return [reedClear(pack, falls, at), falls] as const
  }
  ok(!(await read(epoch))[0], 'active pack must leave lamps dark')
  await put(pack[0], epoch)
  await put(pack[1], epoch + 1000)
  ok(!(await read(epoch + 1000))[0], 'partial clear must leave lamps dark')
  await put(pack[2], epoch + 2000)
  ok(
    (await read(epoch + 2000))[0] && (await read(epoch + 6000))[0],
    'clear should appear on independent fresh reads',
  )
  ok(
    (await read(epoch + respawn - 1))[0],
    'one ms before respawn should be lit',
  )
  const [clear, falls] = await read(epoch + respawn)
  ok(
    !clear &&
      !fallOf(falls.get(pack[0].eid)!, respawn / 1000, epoch + respawn).down,
    'first exact respawn should darken',
  )
  for (const h of pack) await put(h, epoch + respawn + 5000)
  ok((await read(epoch + respawn + 5000))[0], 'second clear should relight')
  ok(
    !(await read(epoch + 2 * respawn + 5000))[0],
    'second respawn should darken',
  )
})

test('Reedmarsh route, existing road shelter and quest access through dusk', () => {
  const v = vale(), path = reedPath(v)
  ok(
    path.length > 120 && reedPosts(v).length >= 7,
    'short way does not reach the bank',
  )
  ok(
    path.every(([x, y, z]) => fits(footing(v), x, z, y)),
    'short way has an obstructed sample',
  )
  const road = roadLink(land, 'mirewood')!.road.c
  ok(
    [...road.xs].every((x, i) => i % 5 !== 0 || sheltered(v, x, road.zs[i])),
    'high road lost shelter',
  )
  const [x, z] = [road.xs[12], road.zs[12]],
    [tx, tz] = [road.xs[32], road.zs[32]]
  ok(
    walk(v, [x, groundAt(v, x, z), z], [tx, groundAt(v, tx, tz), tz]).length >
      1,
    'high road has no walking route',
  )
  for (const g of GIVERS.filter((g) => g.level === land)) {
    ok(
      QUESTS.some((q) => q.giver === g.id) && lifeOf(g, v).home,
      g.id + ' is not an existing giver',
    )
    for (const phase of [0.76, 0.80, 0.96]) {
      const p = where(g, v, [], at(phase))
      ok(
        fits(footing(v), p[0], p[2], p[1]),
        g.id + ' does not stand at a reachable spot',
      )
    }
  }
})

test('fishers share a dusk outward route and return on the same walk, without moving givers', () => {
  nodesOf(land)
  ok(herdOf(land), 'no Reedmarsh fishing grounds')
  const a = vale(), b = vale()
  const long = fishRoute(a, at(FISH_DEPART + 0.01))!.length
  ok(fishingPhase(at(FISH_DEPART - 0.01), long) === null, 'left before dusk')
  const out = at(FISH_DEPART + 0.01), back = at(FISH_RETURN + 0.01)
  ok(
    fishingPhase(out, long)?.phase === 'out' &&
      fishingPhase(back, long)?.phase === 'back',
    'wrong dusk phase',
  )
  ok(
    fishers(a, out).length === 2 && fishers(a, back).length === 2,
    'missing visible walkers',
  )
  ok(
    JSON.stringify(fishers(a, back)) === JSON.stringify(fishers(b, back)),
    'two pages disagree',
  )
  ok(fishers(a, at(0.1)).length === 0, 'still walking next morning')
})

test('reed lamp comparison never overrides the released game', () => {
  const host = 'https://try.yaks.app/vale/'
  ok(
    !visitOf(new URL(host + '?reeds=clear'), epoch),
    'live route was overridden',
  )
  for (const reeds of ['active', 'clear', 'fishers']) {
    ok(
      visitOf(new URL(host + '~draft/?reeds=' + reeds), epoch)?.reeds === reeds,
      'missing draft comparison: ' + reeds,
    )
  }
})
