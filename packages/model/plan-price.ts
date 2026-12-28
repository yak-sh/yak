import type { Price } from './vocab.ts'

/** API-equivalent estimate for the named transport. Included GPT-6.1 Sol
 * Codex usage has no long-context surcharge; API-key usage still does. */
export let planPrice = (
  price: Price | undefined,
  model: string,
  plan: unknown,
): Price | undefined => {
  if (!price?.long || plan != 'codex' || model != 'gpt-6.1-sol') return price
  let { long: _, ...base } = price
  return base
}
