import { cosine, unit } from '@yaks/embedding'
import type { Bundle, Comp, Graph, ReadOpts } from '@yaks/graph'
import { line, sub } from '@yaks/query'

export type Match = { face: string; person?: string; score: number }
export type ReviewMatch = Match & {
  kind: 'person' | 'group' | 'face'
  photo: string
}
export type VectorOf = (eid: string) => Float32Array | null
type Find = Match & { source: string; photo: string }

let photoOf = (row: Bundle) => (row.face as { photo: string }).photo

/** Similar faces from the graph's private image neighbourhood. */
export let matches = async (
  graph: Graph,
  anchor: string,
  vectorOf: VectorOf,
  read: ReadOpts,
  untagged: boolean,
  confirmed = false,
): Promise<Match[]> => {
  let [visible] = await graph.read(
    line`.entity.eid=${anchor} .face !face.photo.faces_set_aside.at`,
    read,
  )
  let query = visible?.face ? vectorOf(anchor) : null
  if (!query) return []
  let near = sub(
    line`.near=${anchor} .order=similar .face !face_copy !face.photo.faces_set_aside.at`,
  )
  let q = untagged
    ? line`${near} !identified`
    : confirmed
    ? line`${near} .identified !identified.score`
    : line`${near} .identified`
  let rows = await graph.read(q, read)
  return rows.flatMap((row) => {
    let face = row.entity.eid
    let vector = vectorOf(face)
    let person = (row.identified as { person?: string } | undefined)?.person
    return vector
      ? [{ face, ...person ? { person } : {}, score: cosine(query, vector) }]
      : []
  })
}

// A review suggestion leaves the decision to the editor. On the archive's
// labeled pairs, correct neighbors at 0.46 and 0.52 were hidden by the old 0.55 cutoff.
export let SUGGEST = 0.4
export let AUTOMATIC = 0.65
export let LEAD = 0.1

/** Show the best strong match for each face on a set-aside photo. Each
 * matching person or other face appears only once, with its best example. */
export let notableFinds = async (
  graph: Graph,
  photo: string,
  vectorOf: VectorOf,
  read: ReadOpts,
): Promise<Find[]> => {
  let [held] = await graph.get([photo], ['faces_set_aside'], read)
  if (!held?.faces_set_aside) return []
  let rows = await graph.read(line`.face.photo=${photo} .face_embedded`, read)
  let found: Find[] = []
  for (let { entity: { eid: source } } of rows) {
    let vector = vectorOf(source)
    if (!vector) continue
    let [other] = await graph.read(
      line`.near=${source} .order=similar .face.photo!=${photo} .face_embedded ?identified .limit=1`,
      read,
    )
    if (!other) continue
    let face = other.entity.eid
    let example = vectorOf(face)
    let score = example ? cosine(vector, example) : 0
    if (score < AUTOMATIC) continue
    let person = other.identified as
      | { person: string; score?: number }
      | undefined
    let named = person && person.score == null
      ? (await graph.get([person.person], ['face_group', 'face_merged'], read))[
        0
      ]
      : undefined
    found.push({
      source,
      face,
      photo: photoOf(other),
      score: Math.min(score, 1),
      ...named && !named.face_group && !named.face_merged
        ? { person: named.entity.eid }
        : {},
    })
  }
  let seen = new Set<string>()
  return found.sort((a, b) => b.score - a.score).filter(({ face, person }) => {
    let key = person ?? face
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** Pick a clear winner among distinct people. A rejection cannot promote the
 * next candidate into an automatic tag. */
export let confident = (
  found: Match[],
  rejected: ReadonlySet<string>,
): Match | undefined => {
  let ranked = found.filter(({ person }) => person).sort((a, b) =>
    b.score - a.score
  )
  let best = ranked[0]
  if (!best?.person || best.score < AUTOMATIC || rejected.has(best.person)) {
    return
  }
  let next = ranked.find(({ person }) => person != best.person)
  if (!next || best.score - next.score >= LEAD) return best
}

/** Scores against human-confirmed, named examples in the same app. */
export let knownMatches = async (
  graph: Graph,
  face: string,
  vectorOf: VectorOf,
  read: ReadOpts,
  crossPhoto = false,
): Promise<Match[]> => {
  let query = vectorOf(face)
  if (!query) return []
  let [source] = crossPhoto ? await graph.get([face], ['face'], read) : []
  let all =
    line`.face .face_embedded .identified !identified.score !face_copy !face.photo.faces_set_aside.at .fields=identified.person`
  let tagged = await graph.read(
    source?.face ? line`${sub(all)} .face.photo!=${photoOf(source)}` : all,
    read,
  )
  let ids = [
    ...new Set(tagged.map((row) => (row.identified as Comp).person as string)),
  ]
  let people = new Set(
    (await graph.get(ids, ['face_group', 'face_merged'], read))
      .filter((row) => !row.face_group && !row.face_merged)
      .map(({ entity }) => entity.eid),
  )
  return tagged.flatMap((row) => {
    let example = row.entity.eid
    let person = (row.identified as Comp).person as string
    let vector = people.has(person) && example != face && vectorOf(example)
    return vector
      ? [{ face: example, person, score: cosine(query, vector) }]
      : []
  })
}

let MATCH_PAGE = 64

/** Find untagged candidates that can match this confirmed example. The
 * individual match decides between this and every other named person. */
export let candidates = async (
  graph: Graph,
  anchor: string,
  vectorOf: VectorOf,
  read: ReadOpts,
  after?: string,
): Promise<{ faces: string[]; next?: string }> => {
  let [reference] = await graph.read(
    line`.entity.eid=${anchor} .face .face_embedded .identified !identified.score !face.photo.faces_set_aside.at !identified.person.face_group.sample`,
    read,
  )
  let vector = reference && vectorOf(anchor)
  if (!vector) return { faces: [] }
  let query =
    line`.face .face_embedded !identified !face_copy !face.photo.faces_set_aside.at .order=entity.eid .limit=${MATCH_PAGE}`
  let rows = await graph.read(
    after ? line`${sub(query)} .entity.eid>${after}` : query,
    read,
  )
  let faces = rows.flatMap(({ entity: { eid } }) => {
    let candidate = vectorOf(eid)
    return candidate && cosine(vector, candidate) >= AUTOMATIC ? [eid] : []
  })
  return {
    faces,
    ...rows.length == MATCH_PAGE ? { next: rows.at(-1)!.entity.eid } : {},
  }
}

export let rejectedPeople = async (
  graph: Graph,
  face: string,
  read: ReadOpts,
): Promise<Set<string>> =>
  new Set(
    (await graph.read(line`.face_rejection.face=${face}`, read))
      .map((row) => (row.face_rejection as { person: string }).person),
  )

export let suggestions = async (
  graph: Graph,
  face: string,
  vectorOf: VectorOf,
  read: ReadOpts,
): Promise<Match[]> => {
  let [found, seen] = await Promise.all([
    matches(graph, face, vectorOf, read, false, true),
    rejectedPeople(graph, face, read),
  ])
  let targets = await graph.get(
    [...new Set(found.flatMap(({ person }) => person ? [person] : []))],
    ['face_group', 'face_merged'],
    read,
  )
  let named = new Set(
    targets.filter((row) => !row.face_group && !row.face_merged).map((
      { entity },
    ) => entity.eid),
  )
  return found.filter(({ person, score }) => {
    if (!person || !named.has(person) || score < SUGGEST || seen.has(person)) {
      return false
    }
    seen.add(person)
    return true
  })
}

/** Compare one face against the archive. The exemplar always comes from
 * another photo, and an unconfirmed tag never supplies an identity. */
export let reviewMatches = async (
  graph: Graph,
  anchor: string,
  vectorOf: VectorOf,
  read: ReadOpts,
  signedPhotos = false,
): Promise<ReviewMatch[]> => {
  let [source] = await graph.read(
    line`.entity.eid=${anchor} .face !face.photo.faces_set_aside.at ?identified`,
    read,
  )
  let vector = source && vectorOf(anchor)
  if (!vector) return []
  let near = sub(
    line`.near=${anchor} .order=similar .face .face.photo!=${
      photoOf(source)
    } !face_copy !face.photo.faces_set_aside.at ?identified .limit=64`,
  )
  let [rows, rejected, reverse] = await Promise.all([
    graph.read(
      signedPhotos
        ? line`${near} .face.photo.photo_signature.aspect`
        : line`${near}`,
      read,
    ),
    rejectedPeople(graph, anchor, read),
    graph.read(line`.face_rejection.person=${anchor}`, read),
  ])
  for (let row of reverse) {
    rejected.add((row.face_rejection as Comp).face as string)
  }
  let personOf = (row: Bundle) =>
    (row.identified as Comp | undefined)?.person as
      | string
      | undefined
  let targets = await graph.get(
    [...new Set(rows.flatMap((row) => personOf(row) ? [personOf(row)!] : []))],
    ['face_group', 'face_merged'],
    read,
  )
  let by = new Map(targets.map((row) => [row.entity.eid, row]))
  let own = personOf(source)
  let found: ReviewMatch[] = []
  for (let row of rows) {
    let face = row.entity.eid
    let person = personOf(row)
    let target = person && by.get(person)
    let sample = vectorOf(face)
    if (!sample || person && (!target || target.face_merged || person == own)) {
      continue
    }
    let score = Math.min(1, cosine(vector, sample))
    let kind: ReviewMatch['kind'] = target
      ? target.face_group ? 'group' : 'person'
      : 'face'
    if (kind == 'person' && (row.identified as Comp).score != null) continue
    if (score < (kind == 'person' ? SUGGEST : 0.55)) continue
    found.push({ face, photo: photoOf(row), person, kind, score })
  }
  let seen = new Set(rejected)
  return found.sort((a, b) => b.score - a.score).filter(({ face, person }) => {
    let key = person ?? face
    if (seen.has(face) || seen.has(key)) return false
    seen.add(key)
    return true
  }).slice(0, 12)
}

/** Review candidates for a person, based on their confirmed face examples. */
export let personSuggestions = async (
  graph: Graph,
  person: string,
  vectorOf: VectorOf,
  read: ReadOpts,
  grouped = false,
): Promise<Match[]> => {
  let [references, rejected] = await Promise.all([
    graph.read(
      line`.identified.person=${person} !identified.score .face .face_embedded !face.photo.faces_set_aside.at .order=-face.score .limit=8`,
      read,
    ),
    graph.read(line`.face_rejection.person=${person}`, read),
  ])
  let seen = new Set(
    rejected.map((row) => (row.face_rejection as { face: string }).face),
  )
  let found: Match[] = []
  for (let { entity: { eid } } of references) {
    if (grouped) {
      found.push(...(await reviewMatches(graph, eid, vectorOf, read))
        .filter(({ kind }) => kind !== 'person'))
    } else found.push(...await matches(graph, eid, vectorOf, read, true))
  }
  return found.sort((a, b) => b.score - a.score).filter(({ face, score }) => {
    if (score < SUGGEST || seen.has(face)) return false
    seen.add(face)
    return true
  }).slice(0, 24).map((match) => ({ ...match, person }))
}

let GROUP = 0.55
let CLUSTER_PAGE = 256
let CLUSTER_LIMIT = 4096

let dot = (a: Float32Array, b: Float32Array) => {
  if (a.length != b.length) return 0
  let score = 0
  for (let i = 0; i < a.length; i++) score += a[i] * b[i]
  return score
}

/** Group connected untagged faces inside a bounded page. Groups and scores
 * are derived on read without creating graph rows. */
export let groups = (rows: Bundle[], vectorOf: VectorOf): string[][] => {
  let vectors = rows.flatMap((row) => {
    let eid = row.entity.eid
    let vector = vectorOf(eid)
    return vector ? [{ eid, vector: unit(vector) }] : []
  })
  let roots = vectors.map((_, i) => i)
  let root = (i: number) => {
    while (roots[i] != i) i = roots[i] = roots[roots[i]]
    return i
  }
  for (let [i, a] of vectors.entries()) {
    for (let j = 0; j < i; j++) {
      if (dot(a.vector, vectors[j].vector) >= GROUP) roots[root(j)] = root(i)
    }
  }
  let by = new Map<number, string[]>()
  for (let [i, { eid }] of vectors.entries()) {
    let key = root(i), group = by.get(key) ?? []
    group.push(eid)
    by.set(key, group)
  }
  return [...by.values()].filter((group) => group.length > 1)
}

/** Unidentified face clusters for one page of the app's collection. */
export let clusters = async (
  graph: Graph,
  vectorOf: VectorOf,
  read: ReadOpts,
  after?: string,
  size = CLUSTER_PAGE,
): Promise<{ clusters: string[][]; next?: string }> => {
  let limit = Number.isSafeInteger(size) && size > 0
    ? Math.min(size, CLUSTER_LIMIT)
    : CLUSTER_PAGE
  let query =
    line`.face .face_embedded !identified !face_copy !face.photo.faces_set_aside.at .fields=entity.eid .limit=${limit}`
  let rows = await graph.read(
    after ? line`${sub(query)} .after=${after}` : query,
    read,
  )
  return {
    clusters: groups(rows, vectorOf),
    ...rows.length == limit ? { next: rows.at(-1)!.entity.eid } : {},
  }
}
