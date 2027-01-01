// Read the same itinerary as the roadside scenery. No chart state is saved.
import { weatherAt } from './air.ts'
import { bellsLeg, DROWNED_BELLS } from './levels/drowned-bells.ts'
import type { Spot } from './levels.ts'
import { chartKnows } from './mapfog.ts'

const { loop, branches } = DROWNED_BELLS
const paths = [
  loop,
  ...branches.map((b) => [
    loop.find((s) => s.id == b.from)!,
    ...b.via,
    loop.find((s) => s.id == b.to)!,
  ]),
]

type Trail = { parts: Spot[][]; branch: boolean; color?: string }

export const chartTrails = (known: ReadonlySet<string>) => {
  const roads = new Set<string>()
  return paths.flatMap((path, index) =>
    path.slice(1).flatMap((to, i): Trail[] => {
      const from = path[i]
      if (!known.has(from.land) || !known.has(to.land)) return []
      const leg = bellsLeg(from, to)
      if (!leg) return []
      const { road } = leg
      const id = [road.from, road.to].sort().join('/')
      if (roads.has(id)) return []
      roads.add(id)
      const parts: Spot[][] = []
      let part: Spot[] = []
      for (let j = 0; j < road.c.xs.length; j++) {
        const x = road.c.xs[j], z = road.c.zs[j]
        if (chartKnows(known, x, z)) part.push([x, z])
        else {
          if (part.length > 1) parts.push(part)
          part = []
        }
      }
      if (part.length > 1) parts.push(part)
      return [{ parts, branch: index > 0 }]
    })
  )
}

export const chartReturnFires = (known: ReadonlySet<string>) =>
  new Set(
    DROWNED_BELLS.fireReturns.flatMap(({ from, to }) =>
      loop.filter((s) => (s.id == from || s.id == to) && known.has(s.land))
        .map((s) => s.land)
    ),
  )

export const trailWeather = (now: number, at: Spot): string => {
  const current = weatherAt(now / 1000, ...at)
  if (current.strength >= 0.6) return `${current.kind} on the trail`
  if (current.strength >= 0.15) return `light ${current.kind} on the trail`
  for (const ago of [45, 90]) {
    const recent = weatherAt(now / 1000 - ago, ...at)
    if (recent.strength >= 0.6) return `trail clearing after ${recent.kind}`
  }
  return 'clear trail'
}
