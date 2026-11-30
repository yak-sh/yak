import { resolvers } from '@yaks/fp'
import {
  type Bundle,
  derivedEid,
  type Eid,
  identityEid,
  mint,
} from '@yaks/graph'
import { line } from '@yaks/query'
import { token } from '@yaks/graph/sha256'

export type Watch = {
  readonly value: Bundle[]
  subscribe: (listener: (rows: Bundle[]) => void) => () => void
  close?: () => void
}

/** The app store client returned by the platform's client.js. */
export type TagStore = {
  watch: (query: string) => Watch
  query: (query: string) => Promise<Bundle[]>
  apply: (bundles: Bundle[]) => unknown
}

export type Tag = { face: string; person: string }
export type Match = { face: string; person?: string; score: number }
export type FaceFind = Match & { source: string; photo: string }
export type Frame = { eid: string; url: string; alt?: string }
export type Portrait = {
  component: string
  property: string
  /** The app may also keep a portrait through a related record. */
  present?: (person: string) => boolean | Promise<boolean>
}
export type NameClue = {
  label: string
  text?: string
  source?: string
  image?: string
}
export type Face = Bundle & {
  face: {
    photo: string
    box: { x: number; y: number; w: number; h: number }
    score: number
  }
  portrait?: { artifact: string; batch?: string }
  identified?: { person: string }
  face_embedded?: { model: string }
}

/** A face row projected with its portrait and confirmed person. */
export let faces = (photo: string): string =>
  line`.face.photo=${photo} ?portrait ?identified ?face_embedded`

/** One photo mark governs its current and future detections. */
export let asideFaces = (photo: string, setAside: boolean): Bundle => ({
  entity: { eid: photo },
  faces_set_aside: setAside ? {} : null,
})

/** Read strong cross-photo matches for a set-aside photo. */
export let faceFinds = async (
  url: URL,
  photo: string,
  signal?: AbortSignal,
): Promise<FaceFind[]> => (await faceAnswer(url, { photo }, signal)).finds ?? []

/** Read private, ephemeral similarity suggestions. */
export let lookup = async (
  url: URL,
  face: string,
  untagged: boolean,
  signal?: AbortSignal,
): Promise<Match[]> =>
  await faceMatches(url, { face, ...untagged ? { untagged: '1' } : {} }, signal)

/** Read review suggestions for a face or for a person's confirmed examples. */
export let faceSuggestions = async (
  url: URL,
  target: { face: string } | { person: string },
  signal?: AbortSignal,
): Promise<Match[]> =>
  await faceMatches(url, { ...target, suggest: '1' }, signal)

let faceMatches = async (
  url: URL,
  params: Record<string, string>,
  signal?: AbortSignal,
): Promise<Match[]> => (await faceAnswer(url, params, signal)).matches ?? []

let faceAnswer = async (
  url: URL,
  params: Record<string, string>,
  signal?: AbortSignal,
): Promise<{ matches?: Match[]; finds?: FaceFind[] }> => {
  let at = new URL('face/matches', url)
  at.search = new URLSearchParams(params).toString()
  let response = await fetch(at, { signal })
  if (!response.ok) throw new Error('Face matches could not be loaded')
  return await response.json()
}

let calls = async (
  store: TagStore,
  name: string,
  args: Record<string, unknown>[],
  ids: Eid[] = args.map(() => mint()),
): Promise<void> => {
  let to = identityEid('tool', [name])
  let rows = args.map((args, i) => ({
    entity: { eid: ids[i] },
    call: { to, args },
  }))
  let eids = rows.map((row) => row.entity.eid)
  let watch = store.watch(line`(.result.call=${eids}|.output.source=${eids}) *`)
  let timer = AbortSignal.timeout(60_000)
  let { promise, resolve, reject } = resolvers<void>()
  let timeout = () => reject(new Error('The tags are still being saved'))
  let check = (rows: Bundle[]) => {
    let failure = rows.find((row) => row.refusal || row.exception)
    if (failure) {
      reject(
        new Error(
          String(
            (failure.content as { body?: string })?.body ??
              'The face could not be tagged',
          ),
        ),
      )
    } else if (rows.filter((row) => row.result).length >= eids.length) resolve()
  }
  let stop = watch.subscribe(check)
  check(watch.value)
  timer.addEventListener('abort', timeout, { once: true })
  try {
    await Promise.all([
      promise,
      Promise.resolve().then(() => store.apply(rows)),
    ])
  } finally {
    timer.removeEventListener('abort', timeout)
    stop()
    watch.close?.()
  }
}

let identify = ({ face, person }: Tag): Bundle => ({
  entity: { eid: face },
  identified: { person, score: null },
})

/** Write one or more tags in one batch. The store supplies attribution. */
export let confirmTags = async (
  store: TagStore,
  tags: Tag[],
): Promise<void> => {
  if (tags.length) await store.apply(tags.map(identify))
}

/** Dismiss one suggestion wherever the app presents it. */
export let rejectTag = async (store: TagStore, tag: Tag): Promise<void> => {
  await store.apply([{
    entity: {
      eid: derivedEid('face-rejection|' + tag.face + '|' + tag.person),
    },
    face_rejection: { ...tag },
  }])
}

/** Remove the identified person from a face. */
export let removeTag = async (store: TagStore, face: string): Promise<void> => {
  await store.apply([{ entity: { eid: face }, identified: null }])
}

/** Confirm the selected faces as one unnamed person, in one write. */
export let confirmGroup = async (
  store: TagStore,
  faces: string[],
): Promise<Eid> => {
  let person = mint()
  let unique = [...new Set(faces)]
  if (!unique.length) throw new Error('Choose faces to confirm')
  await store.apply([
    { entity: { eid: person }, face_group: { sample: unique[0] } },
    ...unique.map((face) => ({
      ...identify({ face, person }),
      $was: { identified: { person: null } },
    })),
  ])
  return person
}

/** Transfer a group to a person, creating that person when supplied. */
export let mergeGroup = async (
  store: TagStore,
  group: string,
  person: string,
  create?: Record<string, unknown>,
  visible: string[] = [],
): Promise<void> => {
  await store.apply([
    { entity: { eid: group }, face_merged: { person } },
    ...create ? [{ ...create, entity: { eid: person } }] : [],
    ...visible.map((face) => ({
      ...identify({ face, person }),
      $was: { identified: { person: token(group) } },
    })),
  ])
}

let set = (row: Bundle | undefined, { component, property }: Portrait) =>
  (row?.[component] as Record<string, unknown> | undefined)?.[property]

/** Fill an empty portrait with the highest-scoring confirmed crop.
 * A concurrent manual selection wins through the graph's precondition. */
export let fillPortrait = async (
  store: TagStore,
  person: string,
  field: Portrait,
): Promise<void> => {
  if (await field.present?.(person)) return
  let [row] = await store.query(line`.entity.eid=${person} *`)
  if (!row || set(row, field) != null) return
  let [best] = await store.query(
    line`.identified.person=${person} .face .portrait .order=-face.score .limit=1`,
  ) as Face[]
  if (!best?.portrait) return
  if (best.portrait.batch) {
    await calls(store, 'face_crop', [{ face: best.entity.eid }])
  }
  let { component, property } = field
  try {
    await store.apply([{
      entity: { eid: person },
      [component]: { [property]: best.portrait.artifact },
      $was: { [component]: { [property]: null } },
    }])
  } catch (error) {
    let [after] = await store.query(line`.entity.eid=${person} *`)
    if (set(after, field) == null) throw error
  }
}

/** Rank matching people first and show each only once. */
export let rankPeople = (found: Bundle[], suggestions: Match[]): Bundle[] => {
  let by = new Map(found.map((row) => [row.entity.eid, row]))
  let ranked: Bundle[] = []
  for (let match of suggestions) {
    let row = match.person && by.get(match.person)
    if (row) {
      ranked.push(row)
      by.delete(row.entity.eid)
    }
  }
  return [...ranked, ...by.values()]
}
