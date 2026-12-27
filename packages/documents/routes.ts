// The `@yaks/documents` routes facet: an app's document doors
// (./document-door.ts) on a host that serves the app's store from its own
// process and has no members, as `yak release serve` does. Whoever reaches it
// reads the app. Search is the host's own, by words and, where it embeds, by
// meaning; a question goes to the model the host lends, and a PDF page is
// drawn by the rasterizer it lends.
import type { Route } from '@yaks/api/routed'
import type { ReadOpts } from '@yaks/graph'
import type { Host } from '@yaks/host'
import type { Rasterizer } from './document-convert.ts'
import { documents, pdfDoor } from './document-door.ts'
import { hits } from './document-search.ts'

export type Options = {
  /** Put a question's input (./document-search.ts `question`) to the model
   * this host answers with: what the model said, as Chat Completions or
   * Workers AI shapes it. A host that lends none refuses questions, and search
   * still answers. */
  answer?: (input: Record<string, unknown>) => Promise<unknown>
  /** reads and draws a PDF's page. A host that lends none has no `/api/pdf`. */
  raster?: Rasterizer
  /** Whom a request reads as (as @yaks/api's `read`; default the person
   * `host.who` names). */
  read?: (
    request: Request,
  ) => ReadOpts | undefined | Promise<ReadOpts | undefined>
}

let refusal = (status: number, code: string, message?: string) =>
  Response.json({ error: { code, message } }, { status })

/** `/api/documents/search`, `/api/documents/ask` and `/api/pdf`, beside the
 * app's pages. */
export let routes = (
  host: Pick<Host, 'graph' | 'who' | 'matches' | 'meaning' | 'report'>,
  { answer, raster, read }: Options = {},
): Route[] => [
  // With no members, whoever reaches the app writes it too.
  ...raster
    ? [{
      method: '*',
      path: '/api/pdf',
      handle: async (req: Request) =>
        (await pdfDoor({
          req,
          path: '/pdf',
          who: { role: 'editor' },
          raster,
          refuse: () => Promise.resolve(refusal(403, 'not_a_writer')),
          json: refusal,
        }))!,
    }]
    : [],
  ...['/documents/search', '/documents/ask'].map((path) => ({
    method: '*',
    path: '/api' + path,
    handle: async (req: Request) =>
      (await documents({
        req,
        path,
        app: { access: 'open' },
        who: { role: null, person: (await host.who?.(req))?.by ?? null },
        refuse: () => Promise.resolve(refusal(403, 'not_a_reader')),
        json: refusal,
        modelAccess: () => Promise.resolve(null),
        search: async ({ words, semantic, scope, ...caller }) => {
          let reader = { ...caller, ...await read?.(req) }
          return await hits(
            {
              get: (ids, comps, opts) =>
                host.graph.get(ids, comps, { ...opts, ...reader }),
            },
            {
              words: async (text, opts) =>
                await host.matches?.(text, { ...opts, reader }) ?? [],
              meaning: semantic ? host.meaning : undefined,
            },
            String(words),
            String(scope),
          )
        },
        answer: async (input) =>
          answer
            ? Response.json(await answer(input))
            : refusal(503, 'unbound', 'No model answers questions here'),
        failed: (error) =>
          void host.report?.(error, { tags: { step: 'documents' } }),
      }))!,
  })),
]
