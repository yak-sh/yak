// An app's declaration slots and serving pointer. The host supplies atomic
// storage and graph binding; deciding what a request stages or selects is
// independent of a Durable Object and its installation duties.
import type { Actor, Bundle, Graph } from '@yaks/graph'
import { json, readBody } from '@yaks/api'
import { ACCEPTED } from '@yaks/platform/door'
import { appDoc, grew, unlent, unmixed, unsaid } from './vocab.ts'
import { type Left, reseeded } from '@yaks/platform/reseed'

type Word = 'vocab' | 'uses' | 'tools'
type Read = (key: string) => string | null
type Write = (key: string, value: string) => void
export type Deferred = (() => void | Promise<void>)[]

/** A candidate is prepared without moving the serving release. */
export let candidate = (request: Request): string | null => {
  let release = request.headers.get('x-yak-release')
  return request.headers.has('x-yak-base-release') && release &&
      /^[a-z0-9-]+$/.test(release)
    ? release
    : null
}

/** Read a candidate's own slot, falling back to the serving declaration. */
export let heldDeclaration = (request: Request, word: Word, read: Read) => {
  let release = candidate(request)
  return (release && read(`${word}:${release}`)) ?? read(word) ?? '{}'
}

/** The slot this request writes. */
export let declarationKey = (request: Request, word: Word) => {
  let release = candidate(request)
  return release ? `${word}:${release}` : word
}

/** Write a candidate slot or the serving slot this request addresses. */
export let stageDeclaration = (
  request: Request,
  word: Word,
  value: string,
  write: Write,
) => {
  write(declarationKey(request, word), value)
}

/** Admission and retained words are the same for every app graph host. */
export let redeclared = (
  request: Request,
  before: unknown,
  body: unknown,
  rows: (component: string, property?: string) => number,
) => {
  let was = appDoc(before)
  let accepted = JSON.parse(request.headers.get(ACCEPTED) ?? '[]')
  let next = unmixed(unlent(
    unsaid(appDoc(body), was, 'vocab.json', accepted),
    was,
    'vocab.json',
    accepted,
  ))
  return grew(was, next, rows)
}

// The rows a store holds for these bundles' fixed eids, read synchronously:
// a seed is staged and selected inside one transaction.
let held = (graph: Graph, bundles: Bundle[]): Bundle[] => {
  let ids = bundles.map((b) => b.entity?.eid)
    .filter((id) => typeof id == 'string' && !id.startsWith('$'))
  let rows = graph.get(ids)
  if (rows instanceof Promise) {
    throw new Error('a staged seed must read synchronously')
  }
  return rows
}

/** A fixed seed row already present, including a tombstone, stays its owner's.
 * A bare spine holds nothing and is nobody's: it is what main keeps of an
 * entity a draft preview's branch made (@yaks/sqlite branches), and the seed
 * the preview wrote there is the same row the release now seeds live. */
let unseeded = (graph: Graph, bundles: Bundle[]): Bundle[] => {
  let kept = new Set(
    held(graph, bundles)
      .filter((b) => Object.keys(b).some((c) => c != 'entity'))
      .map((b) => b.entity.eid),
  )
  return bundles.filter((b) => !kept.has(b.entity?.eid))
}

/** What a seed writes: on a store's first seeding, every row it does not
 * already hold; on a store seeded before (`previous`, the seed it last took),
 * the rows the seed changed where the store still holds what the previous one
 * said, and the rows left because a person changed them since (T-6780). */
export let sowing = (
  graph: Graph,
  bundles: Bundle[],
  previous?: Bundle[],
): { bundles: Bundle[]; left: Left[] } =>
  previous
    ? reseeded(
      previous,
      bundles,
      new Map(held(graph, bundles).map((b) => [b.entity.eid, b])),
    )
    : { bundles: unseeded(graph, bundles), left: [] }

/** The seed a store last took from `from` (an app seeding into this store, or
 * this store's own app where none is named), or undefined where it never took
 * one. A store seeded before its seed was kept reads as an empty one. */
export let priorSeed = (
  read: Read,
  from: string | null | undefined,
): { mark: string; previous?: Bundle[] } => {
  let mark = from ? `seeded:${from}` : 'seeded'
  let release = read(mark) || (from == read('app') && read('seeded'))
  if (!release) return { mark }
  let seed = read(`seed:${release}`)
  return {
    mark,
    previous: seed ? (JSON.parse(seed) as { bundles: Bundle[] }).bundles : [],
  }
}

type Host = {
  read: Read
  write: Write
  own: boolean
  unselectable: Set<string>
  deployed: () => boolean
  prepare: (next: string) => string
  bind: () => void
  seed: (
    bundles: Bundle[],
    actor: Actor | null,
    effects: Deferred,
    previous?: Bundle[],
  ) => unknown
  atomic: (run: () => void, failed: (error: unknown) => void) => void
  failed: (error: unknown, release: string) => void
}

/** Select the directory's release, rolling back the whole transition on failure. */
export let selectDeclaration = (request: Request, host: Host) => {
  let unchanged = () => ({ deploymentMoved: false, effects: [] as Deferred })
  if (candidate(request) || host.own) return unchanged()
  let release = request.headers.get('x-yak-release')
  if (release == null || !/^[a-z0-9-]+$/.test(release)) return unchanged()
  let { read, write } = host
  let active = read('release')
  if (active == release || host.unselectable.has(release)) return unchanged()
  let deploymentMoved = false, selected = true
  let effects: Deferred = []
  host.atomic(() => {
    if (active == null) {
      deploymentMoved = release != '0' && !host.deployed()
      write('release', release)
      return
    }
    let words = ['vocab', 'uses', 'tools'] as const
    let was = read('vocab') ?? '{}', toolsWas = read('tools') ?? '{}'
    let next = read(`vocab:${release}`) ?? read('vocab') ?? '{}'
    if (active != '0' && release != '0') next = host.prepare(next)
    for (let word of words) write(`${word}:${active}`, read(word) ?? '{}')
    for (let word of words) {
      write(
        word,
        word == 'vocab'
          ? next
          : read(`${word}:${release}`) ?? read(word) ?? '{}',
      )
    }
    write('release', release)
    if (read('vocab') != was) host.bind()
    let seed = read(`seed:${release}`)
    let planted = seed
      ? JSON.parse(seed) as {
        bundles: Bundle[]
        actor: Actor | null
        from?: string
      }
      : null
    // A store seeded before takes what this seed changed (`sowing`), and the
    // mark names the seed it now holds, the one the next release compares to.
    if (planted && !request.headers.has('x-yak-base-release')) {
      let { mark, previous } = priorSeed(read, planted.from)
      let result = host.seed(planted.bundles, planted.actor, effects, previous)
      if (result instanceof Promise) {
        throw new Error('a staged seed must apply synchronously')
      }
      write(mark, release)
    }
    deploymentMoved = read('tools') != toolsWas || read('vocab') != was ||
      !host.deployed()
  }, (error) => {
    selected = false
    host.unselectable.add(release)
    host.failed(error, release)
  })
  return selected ? { deploymentMoved, effects } : unchanged()
}

/** The declaration's JSON-object slots, served by either graph host. */
export let declarationSlot = async (
  request: Request,
  word: 'uses' | 'tools',
  read: Read,
  write: Write,
): Promise<Response> => {
  if (request.method == 'GET') {
    return Response.json(JSON.parse(heldDeclaration(request, word, read)))
  }
  if (request.method != 'POST') {
    return Response.json({
      error: 'NotAllowed',
      message: `/${word} takes GET or POST`,
    }, { status: 405, headers: { allow: 'GET, POST' } })
  }
  let body = await readBody(request)
  let held: unknown
  try {
    held = JSON.parse(body.trim() || '{}')
  } catch {
    held = null
  }
  if (!held || typeof held != 'object' || Array.isArray(held)) {
    return json(
      { error: 'Refused', message: `/${word} takes a JSON object` },
      400,
    )
  }
  let now = JSON.stringify(held)
  if (now != read(declarationKey(request, word))) {
    stageDeclaration(request, word, now, write)
  }
  return json({ ok: true, [word]: Object.keys(held) })
}
