import {
  type Affordable,
  ModelError,
  promptBound,
  type Request,
} from '@yaks/model'
import { catalogue, IMAGE_OUTPUT_PRICE, NANO_BANANA } from './catalogue.ts'

export let imageTokens = (req: Request): number => {
  let size = req.input?.size
  let tokens = req.tokens ?? (size == '4K' || size == '8K' ? 16_384 : 4096)
  if (!Number.isSafeInteger(tokens) || tokens < 1 || tokens > 65_536) {
    throw new ModelError(
      'input',
      'Nano Banana 3 output tokens must be between 1 and 65,536',
    )
  }
  return tokens
}

/** Reserve bounded image output at the highest tariff and reserve input text
 * and image references at their published rates. */
export let quote = (
  req: Request,
  remaining: number,
  now: number,
): Affordable | null | undefined => {
  if (req.model != NANO_BANANA) return
  let info = catalogue(now).find((m) => m.name == NANO_BANANA)!
  let items = [...req.items, ...req.turnContext ?? []]
  // Reference images use the standard 1,120 tokens per image at default media
  // resolution. Bound other input by bytes, including framed text and tools.
  let references = items.filter((item) => item.kind == 'image')
  let text = items.filter((item) => item.kind != 'image')
  let input = Math.min(
    info.context!,
    references.length * 1120 +
      promptBound(
        { instructions: req.instructions, items: text },
        info.context!,
        req.tools,
      ),
  )
  let tokens = imageTokens(req)
  let dollars = (input * info.price!.input + tokens * IMAGE_OUTPUT_PRICE) / 1e6
  return dollars <= remaining ? { dollars, tokens } : null
}
