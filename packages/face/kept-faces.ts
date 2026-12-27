// The faces an app's store keeps: who may work with them, the index of their
// vectors, and what the store answers a page asking for matches or a host
// running its face work (./door.ts). The host lends the app, its directory and
// whoever a request or an actor stands for.
import { AsyncLocalStorage } from 'node:async_hooks'
import { type ImageIndex, imageIndex } from '@yaks/embedding'
import type { Actor, Bundle, Graph } from '@yaks/graph'
import { who } from '@yaks/graph/call'
import type { Directory } from '@yaks/platform/directory-client'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Host } from '@yaks/platform/host'
import { instrumentActor } from '@yaks/platform/instrument'
import { CallError } from '@yaks/tools/errors'
import { type appFaces, consenting } from './app-store.ts'
import type { Faces, Standing } from './door.ts'
import { answer, forget, keeping, recognition } from './host.ts'
import { FACE_MODEL } from './protocol.ts'
import type { Access } from './tools.ts'

/** What a host lends the faces one of its stores keeps. */
export type KeptFacesHost<E extends Host> = {
  /** the app the store holds */
  app: () => string | null | undefined
  /** what the face work reaches; null where the host binds none */
  env: () => E | null
  directory: () => Pick<Directory, 'appAt' | 'recognition'>
  /** the app and space of a preview, which no directory lists */
  context: () => { app: App; space: Space } | undefined
  store: ReturnType<typeof appFaces<E>>
  /** the store's main graph */
  graph: () => Graph
  /** where a graph's vectors are kept */
  statements: (graph: Graph) => Parameters<typeof imageIndex>[0]
  /** the person an actor was vouched as */
  person: (actor: Actor | null) => string | null | undefined
  /** a person's level in the app */
  level: (
    space: Space,
    app: App,
    person: string | null,
  ) => Promise<string | null>
  /** who signs what a request asks for */
  signer: (request: Request) => Actor | null
}

export type KeptFaces = {
  access: Access
  /** what the store answers a host that runs its face work */
  work: Faces
  /** the index the read under way ranks faces by */
  searching: () => ImageIndex | undefined
  /** a page's ask for matches on a graph */
  matches: (request: Request, graph: Graph) => Promise<Response>
  /** forgets every vector of a graph */
  forget: (graph: Graph) => Promise<void>
}

let refusal = (error: string, message: string, status: number) =>
  Response.json({ error, message }, { status })

/** The faces a store keeps. */
export let keptFaces = <E extends Host>(host: KeptFacesHost<E>): KeptFaces => {
  let reads = new AsyncLocalStorage<ImageIndex>()
  let indexes = new WeakMap<Graph['storage'], ImageIndex>()

  let indexOf = (graph: Graph): ImageIndex => {
    let index = indexes.get(graph.storage)
    if (!index) {
      index = imageIndex(host.statements(graph), FACE_MODEL)
      indexes.set(graph.storage, index)
    }
    return index
  }

  /** The app whose faces these are, live or previewed. */
  let opened = async () => {
    let env = host.env()
    let eid = host.app()
    if (!eid || !env) {
      throw new Error('Face inference is unbound in this store')
    }
    let dir = host.directory()
    let found = host.context() ?? await dir.appAt(eid)
    if (!found || found.space.trashed || found.app.trashed) {
      throw new CallError('app', 'This app is unavailable')
    }
    let { app, space } = found
    return { env, app, space, consent: consenting(dir, space) }
  }

  /** Whom a face call runs as: an app editor, or the app itself. */
  let standing = async (
    call: Bundle,
    { space, app }: { space: Space; app: App },
  ): Promise<Standing> => {
    let actor = instrumentActor(who(call))
    let person = host.person(actor) ?? actor?.by ?? null
    let level = person == app.eid
      ? 'editor'
      : await host.level(space, app, person)
    if (level != 'editor' && level != 'owner') {
      throw new CallError('access', 'An app editor can work with faces')
    }
    return { person, level }
  }

  let access: Access = async (call, graph) => {
    let at = await opened()
    let caller = await standing(call, at)
    return host.store({
      ...at,
      call,
      graph,
      person: caller.person,
      read: graph.scope(caller),
      recognition: recognition(
        at.consent,
        () => indexOf(graph),
        (index, run) => reads.run(index, run),
      ),
    })
  }

  return {
    access,
    searching: () => reads.getStore(),
    forget: (graph) => forget(graph, indexOf(graph)),
    work: {
      standing: async (call) => await standing(call, await opened()),
      has: (eids) => {
        let index = indexOf(host.graph())
        return Promise.resolve(new Set(eids.filter((eid) => index.get(eid))))
      },
      keep: async (accepted, vectors) => {
        let { consent } = await opened()
        return await keeping(consent, accepted, indexOf(host.graph()))(vectors)
      },
      search: (run) => reads.run(indexOf(host.graph()), run),
    },
    matches: async (request, graph) => {
      if (request.headers.get('x-yak-kernel') != '1') {
        return refusal('NotFound', 'no route', 404)
      }
      let actor = host.signer(request)
      try {
        let store = await access({
          entity: { eid: crypto.randomUUID() },
          ...actor ? { $actor: actor } : {},
        }, graph)
        let query = new URL(request.url).searchParams
        return Response.json(await answer(query, graph, store))
      } catch (error) {
        if (!(error instanceof CallError)) throw error
        return refusal(
          error.code,
          error.message,
          error.code == 'access' ? 403 : 400,
        )
      }
    },
  }
}
