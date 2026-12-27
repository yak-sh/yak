// An app's declaration slots and serving pointer. The host supplies atomic
// storage and graph binding; deciding what a request stages or selects is
// independent of a Durable Object and its installation duties.
import type { Actor, Bundle } from '@yaks/graph'
import { json, readBody } from '@yaks/api'
import { ACCEPTED, BRANCH, branchCall } from './door.ts'
import type { Grown, StoreWords } from './store-words.ts'
import { viewed } from './manifest-words.ts'

export type Word = 'vocab' | 'uses' | 'tools'
export type Read = (key: string) => string | null
export type Write = (key: string, value: string) => void
export type Deferred = (() => void | Promise<void>)[]

/** A candidate is prepared without moving the serving release. */
export let candidate = (request: Request): string | null => {
  let release = request.headers.get('x-yak-release')
  return request.headers.has('x-yak-base-release') && release &&
      /^[a-z0-9-]+$/.test(release)
    ? release
    : null
}

/** Whether a request is a release's or a draft's: the kernel staging a
 * candidate, telling the store it was selected, or making, merging or dropping
 * a draft's branch, and any read or write on a branch. A store whose space's
 * budget is spent still takes the fix that recovers it, tested on its branch
 * first. */
export let releases = (request: Request): boolean => {
  if (request.headers.has(BRANCH)) return true
  if (request.headers.get('x-yak-kernel') != '1') return false
  let path = new URL(request.url).pathname
  return !!candidate(request) || path == '/released' ||
    path.startsWith('/branches')
}

/** Read a candidate's own slot, falling back to the serving declaration. */
export let heldDeclaration = (
  request: Request,
  word: Word,
  read: Read,
): string => {
  let release = candidate(request)
  return (release && read(`${word}:${release}`)) ?? read(word) ?? '{}'
}

/** The slot this request writes. */
export let declarationKey = (request: Request, word: Word): string => {
  let release = candidate(request)
  return release ? `${word}:${release}` : word
}

/** Write a candidate slot or the serving slot this request addresses. */
export let stageDeclaration = (
  request: Request,
  word: Word,
  value: string,
  write: Write,
): void => {
  write(declarationKey(request, word), value)
}

/** Admission and retained words are the same for every app graph host. */
export let redeclared = (
  { appDoc, grew, unlent, unmixed, unsaid }: Pick<
    StoreWords,
    'appDoc' | 'grew' | 'unlent' | 'unmixed' | 'unsaid'
  >,
  request: Request,
  before: unknown,
  body: unknown,
  rows: (component: string, property?: string) => number,
): Grown => {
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

/** The seed a store last took from `from` (its own app, named where the seed
 * was routed beside words another app homes, release-seed.ts), or undefined
 * where it never took one. A store seeded before its seed was kept reads as an
 * empty one. */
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

/** A store seeded before it kept its seed is told what that seed was, as the
 * release before shipped it, so this release's seed is merged with what the
 * store holds rather than sown as a first one. A store that kept its own
 * ignores this. */
export let keepPrior = (
  read: Read,
  write: (key: 'seeded' | 'seed:prior', value: string) => unknown,
  bundles: Bundle[],
): void => {
  if (priorSeed(read, null).previous) return
  write('seed:prior', JSON.stringify({ bundles }))
  write('seeded', 'prior')
}

export type Host = {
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

/** The release this request would select, if it would change the Store. */
export let selectingDeclaration = (
  request: Request,
  host: Pick<Host, 'read' | 'own' | 'unselectable'>,
): string | null => {
  if (candidate(request) || host.own || branchCall(request)) return null
  let release = request.headers.get('x-yak-release')
  if (release == null || !/^[a-z0-9-]+$/.test(release)) return null
  return host.read('release') == release || host.unselectable.has(release)
    ? null
    : release
}

/** Select the directory's release, rolling back the whole transition on failure. */
export let selectDeclaration = (
  request: Request,
  host: Host,
): { deploymentMoved: boolean; effects: Deferred } => {
  let unchanged = () => ({ deploymentMoved: false, effects: [] as Deferred })
  let release = selectingDeclaration(request, host)
  if (release == null) return unchanged()
  let { read, write } = host
  let active = read('release')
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
  write: (key: string, value: string) => void | Promise<void>,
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
  let key = declarationKey(request, word)
  if (now != read(key)) {
    await write(key, now)
  }
  return json({ ok: true, [word]: Object.keys(held) })
}

/** The slot of the tools an app declares, answering a write with whether the
 * views its commands draw their answers in moved: `resources/list` is made of
 * those pages, so the kernel tells everyone who can reach the app. The commands
 * themselves move no list, since the tool roster is fixed. `ensure` stands up
 * the rows a newly served manifest's commands are called at. */
export let toolsDoor = async (
  request: Request,
  { read, write, ensure }: {
    read: Read
    write: (key: string, value: string) => void | Promise<void>
    ensure: () => Promise<unknown>
  },
): Promise<Response> => {
  let key = declarationKey(request, 'tools')
  let was = heldDeclaration(request, 'tools', read)
  let answer = await declarationSlot(request, 'tools', read, write)
  if (!answer.ok || request.method != 'POST') return answer
  let now = read(key) ?? '{}'
  if (now != was && !candidate(request)) await ensure()
  let said = await answer.json() as Record<string, unknown>
  return Response.json({ ...said, views: viewed(now) != viewed(was) })
}
