// Cloudflare Workers AI bindings and the option references a host config uses
// to lend them to the provider facet.
import type { Markdown } from './documents.ts'
import type { Binding } from './mod.ts'

export type AiBindings = {
  AI?: Binding & {
    gateway?(id: string): { getUrl(provider?: string): Promise<string> }
    toMarkdown?: Markdown
  }
  AI_GATEWAY?: string
}

/** Provider options resolved against Worker bindings at composition. */
export let bindingOptions = (
  successors: Record<string, string> = {},
): Record<string, unknown> => ({
  ai: { binding: 'AI' },
  gateway: { binding: 'AI_GATEWAY' },
  successors,
})
