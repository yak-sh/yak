// Read the same itinerary as the roadside scenery. No chart state is saved.
import { weatherAt } from './air.ts'
import { branchStops, CIRCUITS } from './levels/circuits.ts'
import { bellsLeg } from './levels/drowned-bells.ts'
import type { Spot } from './levels.ts'
import { pathOf, WAYS } from './trails.ts'
import { chartKnows } from './mapfog.ts'

const paths = CIRCUITS.flatMap((c) => [
  { stops: c.loop, branch: false },
  ...c.branches.map((b) => ({ stops: branchStops(c, b), branch: true })),
])

type Trail = { parts: Spot[][]; branch: boolean; color?: string }

export const chartTrails = (known: ReadonlySet<string>) => {
  const roads = new Set<string>()
  return paths.flatMap(({ stops: path, branch }) =>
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
      return [{ parts, branch }]
    })
  )
}

/** The lit stretches of road a hero has found, and what they are called. */
export const chartLit = (
  known: ReadonlySet<string>,
  lit: ReadonlySet<string>,
) =>
  WAYS.filter((w) => lit.has(w.id)).map((w) => {
    const parts: Spot[][] = [[]]
    for (const at of pathOf(w, w.way.lit!)) {
      if (chartKnows(known, ...at)) parts.at(-1)!.push(at)
      else if (parts.at(-1)!.length) parts.push([])
    }
    return {
      title: w.way.title,
      parts: parts.filter((p) => p.length > 1),
      branch: false,
      color: '#ffe58b',
    }
  })

export const chartReturnFires = (known: ReadonlySet<string>) =>
  new Set(
    CIRCUITS.flatMap(({ loop, fireReturns }) =>
      fireReturns.flatMap(({ from, to }) =>
        loop.filter((s) => (s.id == from || s.id == to) && known.has(s.land))
          .map((s) => s.land)
      )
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
