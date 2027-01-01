// The module a config's `app` kind names (@yaks/cli/stack `StackModule`): each
// child is an app served from a release directory on this machine, over the
// plugins yaks.app composes an app's store from (@yaks/platform/config
// `appConfig`). What the child holds is said by `release.json` beside its
// graph, which `yak release serve` writes (./serve.ts), so a child is made
// from its config path alone and never reads its parent's graph.
//
// The child answers the app's files and worker (@yaks/serving/routes), its
// forms, documents and uploads, the client its pages import (@yaks/store) and
// the store's own doors under `/api`. Its parent has said who is asking; a
// write is held to the app's access by @yaks/member's guard, as on yaks.app.
import type { Child, Stack } from '@yaks/cli/stack'
import type { Host } from '@yaks/host'
import { configured, type Plug } from '@yaks/host/config'
import { taking, wordsOf } from '@yaks/host/words'
import { facet } from '@yaks/cli/host'
import { commandsOf } from '@yaks/connector/app-commands'
import { local, raster, seeing } from '@yaks/documents/document-local'
import * as disk from '@yaks/file/io'
import { type Actor, signed } from '@yaks/graph'
import type { AppRunner } from '@yaks/host/app-runner'
import { roleLevel, roleRows, writes } from '@yaks/member'
import {
  appGuard,
  appReader,
  signer,
  type Vouch,
} from '@yaks/member/app-authority'
import type { LocalApps } from '@yaks/native/app-runner'
import { completions, type Server } from '@yaks/openai/completions'
import { appConfig } from '@yaks/platform/config'
import type { App, Space } from '@yaks/platform/directory-types'
import { GRANT } from '@yaks/platform/routes'
import type { Calling } from '@yaks/store/door'
import { bare, lends } from '@yaks/store/lent'
import { appDocs, owned, owns } from '@yaks/store/manifest'
import { commands } from '@yaks/tools/declared'
import type { Vocab, VocabDoc } from '@yaks/vocab'
import type { Acting } from '@yaks/workflow'
import {
  caller,
  type Held,
  localWorker,
  outbound,
  secretly,
} from './local-worker.ts'
import { workerIn } from './released-worker.ts'
import { catalogIn, modulesOf, reader, release, sourcesIn } from './released.ts'

/** The file beside a child's graph that says what it serves. */
export let PLACED = 'release.json'

/** What a child serves, and how. */
export type Placed = {
  /** the release directory, whole */
  release: string
  app: { eid: string; slug: string }
  space: { eid: string; slug: string }
  /** who works at this machine, as the entity their name resolves to */
  person?: string
  /** run the release's own worker (default no). Only for code this machine's
   * owner trusts: it runs without the process's permissions, but nothing
   * bounds the memory it takes or the addresses it calls */
  worker?: boolean
  /** a vision model that reads scanned PDFs and pictures uploaded to the
   * app and answers questions about its documents, each costing its tokens: an
   * OpenAI-compatible server that asks no key, and the model's name there
   * (default none, so scans are left unread and questions refused) */
  model?: Server
  /** where compiled modules are kept (default `modules` beside the graph);
   * one folder shared by releases compiles each file and package once */
  modules?: string
  /** the toolkit catalog @yaks dependencies compile from, a JSON file
   * (bin/compiler-packages.ts writes yaks.app's); without one, a release
   * that names a @yaks package loads its scripts as written */
  catalog?: string
}

/** Makes the runner of a release's worker from what this host resolves for
 * it (@yaks/native/app-runner `appRunner`). */
export type Running = (apps: LocalApps<Calling>) => AppRunner<Calling>

// What a child adds to a plugin's facets: the doors an app answers beside its
// pages, and the clock that fires its own wakes.
let ADDED: Record<string, 'routes' | 'service'> = {
  '@yaks/documents': 'routes',
  '@yaks/forms': 'routes',
  '@yaks/wake': 'service',
}

/** An app's plugins as a child on this machine lists them. `yak/models` is
 * left out: it works only where a kernel lends models. */
export let plugins: Plug[] = [
  ...appConfig.plugins!.flatMap((plug): Plug[] => {
    let one = typeof plug == 'string' ? { use: plug } : plug
    if (one.use.startsWith('yak/')) return []
    // Named whole, it would bring the release command's tools with it.
    if (one.use == '@yaks/platform') {
      return [{ ...one, facets: ['vocab', 'graph', 'effects'] }]
    }
    let more = ADDED[one.use]
    return [
      more && one.facets ? { ...one, facets: [...one.facets, more] } : plug,
    ]
  }),
  { use: '@yaks/serving', facets: ['routes'] },
  { use: '@yaks/blob', facets: ['routes'], with: { app: true } },
  { use: '@yaks/store', facets: ['routes'] },
  // A page's client finds its store's doors beside itself, at `./api/`.
  {
    use: '@yaks/api',
    facets: ['vocab', 'tools', 'routes'],
    with: { under: '/api' },
  },
]

/** An app's words composed with its plugins', as its child speaks them. */
export let speaking = async (): Promise<(manifest: VocabDoc) => Vocab> => {
  let vocabs = await taking(configured({ plugins }), 'vocab', facet)
  return (manifest) => wordsOf(vocabs, appDocs(manifest)).vocab
}

/** Refuses the release at `dir` in one sentence where its permission or owner
 * names resolve to nothing in the words its store composes. */
export let checked = async (dir: string): Promise<void> => {
  let { vocab, file } = await release(dir)
  if (owns(vocab)) owned((await speaking())(vocab), file)
}

/** The app a child holds, made whole from the release it serves. `running` is
 * what runs its worker (default a Deno Worker for each request). */
export let stack = async (child: Child, running?: Running): Promise<Stack> =>
  holding(
    JSON.parse(await disk.readTextFile(disk.join(child.dir, PLACED))),
    child,
    running,
  )

/** {@link stack}, for a child whose host says what it serves itself. */
export let holding = async (
  placed: Placed,
  { name, dir, config }: Child,
  running?: Running,
): Promise<Stack> => {
  let { release: from, person } = placed
  let { vocab, source, file: manifestFile } = await release(from)
  let held: Held = {
    name,
    space: placed.space as Space,
    app: placed.app as App,
    person,
    secret: secretly(),
  }
  let { eid, slug } = placed.app
  let file = reader(from)
  let catalog = catalogIn(placed.catalog)
  // The worker's doors are this host's own, asked once it is composed.
  let host: Host | undefined
  let runner = placed.worker
    ? (running ?? (await import('@yaks/native/app-runner')).appRunner)({
      load: workerIn(
        file,
        async () => Object.keys(await sourcesIn(from)),
        catalog,
      ),
      outbound: outbound(
        held,
        (req) => host!.handler!(req),
        (input, init) => (host?.fetch ?? fetch)(input, init),
      ),
    })
    : undefined
  let worker = runner && localWorker({
    ...held,
    runner,
    report: (error) => host?.report?.(error),
  })
  // The parent says the app's access on each request it forwards, and the
  // guard reads it from this graph.
  let known = caller(held)
  let mode: string | null = null
  // Whom the parent last vouched, by who their writes are signed as: the
  // guard is asked about a write by its signature alone.
  let vouches = new Map<string, Vouch>()
  let called = async (req: Request) => {
    let who = await known(req)
    // The app's own rows say what level its custom roles hold.
    if (who?.roles) {
      let rows = await roleRows(host!.graph.storage)
      who = { ...who, level: roleLevel(who.roles, rows) }
    }
    let by = who && signer(who)?.by
    if (who && by) vouches.set(by, who)
    let said = req.headers.get('x-yak-access')
    if (who && said && said != mode && !req.headers.has(GRANT)) {
      await host!.graph.apply([{ entity: { eid }, access: { mode: said } }], {
        trusted: true,
      })
      mode = said
    }
    return who
  }
  let server = placed.model
  // The host is composed after this, and hears how the server fares.
  let ask = server &&
    ((input: unknown) => completions(server, fetch, host?.observed)(input))
  let lend = lends({
    ...bare(name, vocab),
    file,
    worker,
    caller: called,
    modules: modulesOf(
      from,
      placed.modules ?? disk.join(dir, 'modules'),
      catalog,
      `/${slug}`,
    ),
  })
  // Its worker writes as the app, anyone else holds what the parent vouched,
  // and what this process does itself is the store's own work.
  let level = (me: string) => (_who: unknown, { by, via }: Actor) =>
    by
      ? by == eid
        ? 'editor'
        : by == person
        ? 'owner'
        : vouches.get(by)?.level ?? null
      : via == me
      ? 'owner'
      : null
  let holder = ({ by }: Actor) => {
    let who = by ? vouches.get(by) : undefined
    return who?.person && who.roles
      ? { person: who.person, roles: who.roles }
      : undefined
  }
  let read = async (req: Request) => {
    let who = await called(req)
    return who && appReader(who)
  }
  // A step's author as this process knows them: the app, this machine's
  // person, or whom the parent last vouched. Anyone else holds nothing here.
  let as = (by: string): Acting | null => {
    let who = vouches.get(by)
    let held = level('')(by, { by })
    if (!writes(held)) return null
    return {
      read: (query) =>
        host!.graph.read(query, {
          ...who ? appReader(who) : { person: by, level: held },
          ...by == eid ? { administrative: true } : {},
        }),
      write: (bundles) => host!.graph.apply(signed(bundles, { by })),
    }
  }
  let more: Record<string, Record<string, unknown>> = {
    '@yaks/workflow': { as },
    // An upload is read on this machine; a scan or picture is read, and a
    // question about the documents answered, by the model lent.
    '@yaks/documents': {
      converter: ask ? seeing(ask) : local,
      answer: ask,
      raster,
      read,
    },
    '@yaks/api': { read },
    '@yaks/blob': { read },
    '@yaks/member': {
      guard: (host: Pick<Host, 'vocab' | 'me'>) =>
        appGuard(eid, host.vocab, vocab, {
          level: level(host.me),
          holder,
          commands: () =>
            Object.keys(
              commandsOf(source, vocab, slug, host.vocab.all, manifestFile),
            ),
        }),
    },
  }
  return {
    config: { ...config, plugins },
    lent: {
      appRunner: runner,
      docs: appDocs(vocab),
      tools: (host) =>
        commands(
          commandsOf(source, vocab, slug, host.graph.vocab.all, manifestFile),
          worker?.command,
        ),
      options: (plugin, own) => ({ ...lend(plugin, own), ...more[plugin] }),
      start: (made) => void (host = made),
    },
  }
}
