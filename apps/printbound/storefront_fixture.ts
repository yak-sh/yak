import { whole } from '@yaks/query'
import { type Bundle, graph } from '@yaks/graph'
import { Stale, STATUS } from '@yaks/graph/errors'
import { ram } from '@yaks/ram'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { printDoc } from '@yaks/print/vocab'
import { store } from '@yaks/store'

// A store of `manifest`'s words beside the print words both apps' stores speak
// (@yaks/print).
export let memory = (manifest: VocabDoc) => {
  // The platform's own words, each where the test's manifest has none.
  let platform: Record<string, unknown> = {
    doc: {
      component: true,
      type: 'object',
      properties: { title: { type: 'string' }, body: { type: 'string' } },
    },
    session: {
      component: true,
      type: 'object',
      properties: { status: { type: 'string' } },
    },
    entry: {
      component: true,
      type: 'object',
      properties: { session: { type: 'string' }, seq: { type: 'number' } },
    },
    content: {
      component: true,
      type: 'object',
      properties: { body: { type: 'string' } },
    },
    attachment: {
      component: true,
      type: 'object',
      properties: {
        artifact: { type: 'string' },
        audience: { type: 'string' },
      },
    },
    output: {
      component: true,
      type: 'object',
      properties: { source: { type: 'string', ref: 'entity' } },
    },
    // What the print rules (@yaks/print/rules.json) read of the
    // platform's commands and their outcomes.
    tool: {
      component: true,
      type: 'object',
      properties: { name: { type: 'string' } },
    },
    call: {
      component: true,
      type: 'object',
      properties: {
        to: { type: 'string', ref: 'entity' },
        source: { type: 'string', ref: 'entity' },
        args: { type: 'object' },
      },
    },
    result: {
      component: true,
      type: 'object',
      properties: { call: { type: 'string', ref: 'entity' } },
    },
    exception: {
      component: true,
      type: 'object',
      properties: { value: { type: 'string' } },
    },
    refusal: { component: true, type: 'object', properties: {} },
    interrupted: { component: true, type: 'object', properties: {} },
    // A model request's choice and fate (@yaks/session).
    using: {
      component: true,
      type: 'object',
      properties: {
        provider: { type: 'string' },
        model: { type: 'string' },
        zdr: { type: 'boolean' },
      },
    },
    sending: {
      component: true,
      type: 'object',
      properties: {
        instructions: { type: 'string' },
        tools: { type: 'array', items: { type: 'string' } },
      },
    },
    failed: {
      component: true,
      type: 'object',
      properties: { reason: { type: 'string' } },
    },
    notice: { component: true, type: 'object', properties: {} },
    wake: {
      component: true,
      type: 'object',
      properties: { at: { type: 'string' }, every: { type: 'string' } },
    },
    // A builder's build and its takes (@yaks/builders), which an app's rules
    // read; `built.current` is stored here where the platform computes it.
    build: {
      component: true,
      type: 'object',
      properties: {
        builder: { type: 'string', ref: 'entity' },
        variant: { type: 'string' },
        for: { type: 'string', ref: 'entity' },
        inputs: { type: 'string' },
        stale: { type: 'boolean' },
      },
    },
    built: {
      component: true,
      type: 'object',
      properties: {
        build: { type: 'string', ref: 'entity' },
        artifact: { type: 'string' },
        inputs: { type: 'string' },
        current: { type: 'boolean' },
      },
    },
    // The platform's paid order, which the print payment rule reads.
    order: {
      component: true,
      type: 'object',
      properties: {
        quote: { type: 'string', ref: 'entity' },
        buyer: { type: 'string' },
        status: { type: 'string' },
      },
    },
  }
  let vocab = loadVocab([printDoc, manifest, {
    $defs: Object.fromEntries(
      Object.entries(platform).filter(([name]) => !manifest.$defs?.[name]),
    ),
  } as VocabDoc])
  let g = graph({ vocab, storage: ram(vocab) })
  g.install()
  let binding = {
    async fetch(path: string, init?: RequestInit): Promise<Response> {
      let url = new URL(path, 'https://store.invalid')
      if (url.pathname === '/query') {
        return Response.json(
          await g.read(whole(url.searchParams.get('q') ?? '')),
        )
      }
      let body = JSON.parse(String(init!.body)) as { entities: Bundle[] }
      try {
        return Response.json({ bundles: await g.apply(body.entities) })
      } catch (error) {
        if (!(error instanceof Stale)) throw error
        return Response.json({ error: 'Stale' }, { status: STATUS.Stale })
      }
    },
  }
  return { g, binding, db: store(binding) }
}

/** The app's files as its FILES binding hands them over. */
export let released = {
  fetch: async (path: string) => {
    try {
      return new Response(
        await Deno.readTextFile(new URL('.' + path, import.meta.url)),
      )
    } catch {
      return new Response('not found', { status: 404 })
    }
  },
}
