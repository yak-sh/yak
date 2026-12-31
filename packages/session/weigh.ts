// Which of the words behind some lines are about those lines. A remark is
// linked to a commit, and a commit changes many lines its remark never spoke
// of. Two things tell them apart, and each alone misses what the other finds:
// how near the remark is in meaning to the lines, and how few lines the commit
// changed. Over ten past regressions a palette remark sat behind a 307-line
// commit and was among the nearest in meaning, while "Saved" keeping its green
// dot was 68th of 98 in meaning and first by its 2-line commit (T-13016).
import { behind, each, sizes, type Span } from '@yaks/git/behind'
import type { Run } from '@yaks/git/land'
import type { Bundle, Eid, Graph } from '@yaks/graph'
import type { Meaning } from '@yaks/host'
import { QUOTED } from '@yaks/memory/earlier'
import { line } from '@yaks/query'
import { settled } from './settled.ts'

/** Something a person said, weighed against the lines it is behind. */
export type Weighed = {
  said: Bundle
  /** the lines the smallest commit made on it changed */
  size: number
  /** how near it is in meaning, where that could be asked */
  near?: number
  /** which of the parts asked about it is behind, the likeliest first */
  part: number
}

// A commit this small is about the lines it changed, whatever its remark says.
let SMALL = 10

/**
 * Whether words behind some lines are about them, as far as can be told.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let said = { entity: { eid: 'a' } }
 * equal(fits({ said, size: 900, near: .8, part: 0 }), true)
 * equal(fits({ said, size: 2, near: .5, part: 0 }), true)
 * equal(fits({ said, size: 900, near: .5, part: 0 }), false)
 * let floors = { near: .7, small: .55 }
 * equal(fits({ said, size: 900, near: .68, part: 0 }, floors), false)
 * equal(fits({ said, size: 2, near: .5, part: 0 }, floors), false)
 * ```
 */
export let fits = (
  { near, size }: Weighed,
  floors: { near: number; small: number } = { near: QUOTED, small: 0 },
): boolean =>
  near == null || near >= (size <= SMALL ? floors.small : floors.near)

let places = <T>(all: T[], by: (one: T) => number): Map<T, number> =>
  new Map(all.toSorted((a, b) => by(a) - by(b)).map((one, i) => [one, i]))

/**
 * The likeliest first, by its place in each order rather than by any one
 * number, since a similarity and a count of lines share no scale. Words asked
 * about in plain language (`parts`) also count the part they are behind, and
 * their meaning twice.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let one = (eid: string, size: number, near: number) =>
 *   ({ said: { entity: { eid } }, size, near, part: 0 })
 * let all = [one('far', 900, .5), one('near', 300, .8), one('small', 2, .6)]
 * equal(likeliest(all).at(-1)?.said.entity.eid, 'far')
 * let tied = [one('b', 300, .7), one('a', 300, .8)]
 * equal(likeliest(tied)[0].said.entity.eid, 'a')
 * ```
 */
export let likeliest = (all: Weighed[], parts = false): Weighed[] => {
  let near = places(all, (w) => -(w.near ?? 0))
  // Words behind one commit tie on its size, and the nearer of them goes first.
  let size = places([...near.keys()], (w) => w.size)
  let worth = (place: number) => 1 / (11 + place)
  let score = (w: Weighed) =>
    worth(near.get(w)!) * (parts ? 2 : 1) + worth(size.get(w)!) +
    (parts ? worth(w.part) : 0)
  return all.toSorted((a, b) => score(b) - score(a))
}

/** What was said behind each of `parts`, each remark once, with the smallest
 * commit made on it and the first part it is behind. */
export let weighed = async (
  g: Pick<Graph, 'vocab' | 'read' | 'get'>,
  git: Run,
  root: string,
  rev: string,
  parts: Span[][],
): Promise<Weighed[]> => {
  let out = new Map<Eid, { said: Bundle; shas: Set<string>; part: number }>()
  await each([...parts.entries()], async ([part, spans]) => {
    for (let f of await settled(g, await behind(git, root, rev, spans))) {
      let eid = f.said.entity.eid
      let had = out.get(eid) ?? { said: f.said, shas: new Set(), part }
      for (let sha of f.shas) had.shas.add(sha)
      had.part = Math.min(had.part, part)
      out.set(eid, had)
    }
  })
  return await measured(git, root, [...out.values()])
}

/** Words and the commits made on them, with the smallest commit's lines. */
export let measured = async (
  git: Run,
  root: string,
  all: { said: Bundle; shas: Iterable<string>; part?: number }[],
): Promise<Weighed[]> => {
  let sized = await sizes(git, root, [
    ...new Set(all.flatMap((f) => [...f.shas])),
  ])
  return all.map(({ said, shas, part = 0 }) => ({
    said,
    part,
    size: Math.min(...[...shas].map((sha) => sized.get(sha) || Infinity)),
  }))
}

// How much of a part is compared: a longer text is near everything. And how
// many parts are, the longest first.
let TEXT = 1500
let TEXTS = 12

/** `all`, each with how near it is in meaning to the nearest of `texts`. */
export let nearing = async (
  all: Weighed[],
  texts: string[],
  meaning?: Meaning,
): Promise<Weighed[]> => {
  if (!meaning || !all.length || !texts.length) return all
  let ids = all.map((w) => w.said.entity.eid)
  let near = new Map<Eid, number>()
  let some = texts.toSorted((a, b) => b.length - a.length).slice(0, TEXTS)
  await each(some, async (text) => {
    let hits = await meaning(text.slice(0, TEXT), {
      within: line`.entity.eid=${ids}`,
      limit: ids.length,
      excerpts: false,
    })
    for (let h of hits) {
      near.set(h.entity, Math.max(near.get(h.entity) ?? 0, h.similarity))
    }
  })
  // Words with no vector yet cannot be told from unrelated ones.
  return near.size
    ? all.map((w) => ({ ...w, near: near.get(w.said.entity.eid) ?? 0 }))
    : all
}
