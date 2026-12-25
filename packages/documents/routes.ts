// The `@yaks/documents` routes facet: an app's document doors
// (./document-door.ts) on a host that serves the app's store from its own
// process and has no members, as `yak release serve` does. Whoever reaches it
// reads the app. Search is the host's own, by words and, where it embeds, by
// meaning; a question goes to the model the host lends.
import type { Route } from '@yaks/api/routed'
import type { Host } from '@yaks/host'
import { documents } from './document-door.ts'
import { hits } from './document-search.ts'

export type Options = {
  /** Put a question's input (./document-search.ts `question`) to the model
   * this host answers with: what the model said, as Chat Completions or
   * Workers AI shapes it. A host that lends none refuses questions, and search
   * still answers. */
  answer?: (input: Record<string, unknown>) => Promise<unknown>
}

let refusal = (status: number, code: string, message?: string) =>
  Response.json({ error: { code, message } }, { status })

/** `/api/documents/search` and `/api/documents/ask`, beside the app's pages. */
export let routes = (
  host: Pick<Host, 'graph' | 'who' | 'matches' | 'meaning' | 'report'>,
  { answer }: Options = {},
): Route[] =>
  ['/documents/search', '/documents/ask'].map((path) => ({
    method: '*',
    path: '/api' + path,
    handle: async (req) =>
      (await documents({
        req,
        path,
        app: { access: 'open' },
        who: { role: null, person: (await host.who?.(req))?.by ?? null },
        refuse: () => Promise.resolve(refusal(403, 'not_a_reader')),
        json: refusal,
        modelAccess: () => Promise.resolve(null),
        search: ({ words, semantic, scope, ...reader }) =>
          hits(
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
          ),
        answer: async (input) =>
          answer
            ? Response.json(await answer(input))
            : refusal(503, 'unbound', 'No model answers questions here'),
        failed: (error) =>
          void host.report?.(error, { tags: { step: 'documents' } }),
      }))!,
  }))
