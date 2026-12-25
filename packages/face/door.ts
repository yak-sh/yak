// What a store answers a host that runs its face work over its door. The host
// does the inference; the store judges the caller, reads its rows as that
// caller, and keeps the vectors, which never leave it.
import type { Bundle, Graph, ReadOpts } from '@yaks/graph'
import { stringify as lined } from '@yaks/query'
import { CallError } from '@yaks/tools/errors'
import { decode, stringify } from '@yaks/vocab/wire'

/** Who a face call runs as, and the level they hold on the app. */
export type Standing = { person: string | null; level: string }

type Asked = {
  as: Standing
  q?: string
  eids?: string[]
  comps?: string[]
  rows?: boolean
}

/** The store's half. */
export type Faces = {
  /** the caller of `call`, refused unless they may work with faces */
  standing: (call: Bundle) => Promise<Standing>
  /** which of these faces have a vector */
  has: (eids: string[]) => Promise<Set<string>>
  /** keep vectors made under the consent `accepted`, refused once it changed:
   * the faces kept */
  keep: (
    accepted: string,
    vectors: Map<string, Float32Array>,
  ) => Promise<Set<string>>
  /** run a read with the index `.near` ranks faces by */
  search: <T>(run: () => T) => T
}

let STANDING = '/faces/standing'
let READ = '/faces/read'
let HAS = '/faces/has'
let KEEP = '/faces/keep'

let told = (value: unknown) =>
  new Response(stringify(value), {
    headers: { 'content-type': 'application/json' },
  })

let packed = (vector: Float32Array) =>
  new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength)
    .toBase64()
let unpacked = (said: string) =>
  new Float32Array(Uint8Array.fromBase64(said).buffer)

/** Those paths, for a host to serve to requests it trusts and to nobody else
 * (@yaks/api `Options.trusted`). */
export let faceDoor = (
  faces: () => Faces,
): Record<string, (request: Request, graph: Graph) => Promise<Response>> => ({
  [STANDING]: async (request, graph) => {
    let { call } = await request.json() as { call: Bundle }
    return told(await faces().standing(decode(graph.vocab, [call])[0]))
  },
  [READ]: async (request, graph) => {
    let { as, q, eids, comps, rows } = await request.json() as Asked
    let read = graph.scope(as)
    return told(
      await faces().search(async () =>
        eids
          ? await graph.get(eids, comps, read)
          : rows
          ? await graph.rows(q as never, read)
          : await graph.read(q as never, read)
      ),
    )
  },
  [HAS]: async (request) => {
    let { eids } = await request.json() as { eids: string[] }
    return told([...await faces().has(eids)])
  },
  [KEEP]: async (request) => {
    let { accepted, vectors } = await request.json() as {
      accepted: string
      vectors: [string, string][]
    }
    let kept = new Map(vectors.map(([eid, v]) => [eid, unpacked(v)]))
    return told([...await faces().keep(accepted, kept)])
  },
})

// A refusal keeps its class over the door, so a job records its words.
let answered = async (response: Response) => {
  let body = await response.text()
  if (response.ok) return JSON.parse(body)
  let said: Record<string, unknown> = {}
  try {
    said = JSON.parse(body) ?? {}
  } catch { /* not a refusal's JSON: said as it came */ }
  let { error, message, ...rest } = said
  if (error == 'CallError' && typeof rest.code == 'string') {
    throw new CallError(
      rest.code,
      String(rest.summary ?? message),
      rest.detail == null ? undefined : String(rest.detail),
    )
  }
  throw Object.assign(new Error(String(message ?? body)), rest, {
    name: String(error ?? 'Error'),
    status: response.status,
  })
}

/** The host's half: a store's faces over its door, which `go` reaches with
 * whatever makes the store trust this host. Its reads take a {@link Standing}
 * as their options, and each has the index lent. */
export let facesOver = (
  go: (path: string, init: RequestInit) => Promise<Response>,
): Omit<Faces, 'search'> & Pick<Graph, 'get' | 'read' | 'rows'> => {
  let post = async (path: string, body: unknown) =>
    await answered(
      await go(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: stringify(body),
      }),
    )
  let as = (read?: ReadOpts): Standing => {
    if (!read?.level) throw new Error('a face read names its caller')
    return { person: read.person ?? null, level: read.level }
  }
  let line = (q: unknown) => typeof q == 'string' ? q : lined(q as never)
  return {
    standing: (call) => post(STANDING, { call }),
    has: async (eids) =>
      new Set<string>(eids.length ? await post(HAS, { eids }) : []),
    keep: async (accepted, vectors) =>
      new Set<string>(
        await post(KEEP, {
          accepted,
          vectors: [...vectors].map(([eid, v]) => [eid, packed(v)]),
        }),
      ),
    get:
      (async (eids: string[], comps?: string[], read?: ReadOpts) =>
        eids.length
          ? await post(READ, { as: as(read), eids, comps })
          : []) as Graph['get'],
    read:
      ((q: unknown, read?: ReadOpts) =>
        post(READ, { as: as(read), q: line(q) })) as Graph['read'],
    rows:
      ((q: unknown, read?: ReadOpts) =>
        post(READ, { as: as(read), q: line(q), rows: true })) as Graph['rows'],
  }
}
