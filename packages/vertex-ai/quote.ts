import {
  type Affordable,
  ModelError,
  promptBound,
  type Request,
} from '@yaks/model'
import { catalogue, IMAGE_OUTPUT_PRICE, NANO_BANANA } from './catalogue.ts'
import { composing, songQuote } from './music.ts'
import { filming, videoQuote } from './video.ts'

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
 * and image references at their published rates. A video costs what Veo
 * bills for its seconds, and music what Lyria bills for a song. */
export let quote = (
  req: Request,
  remaining: number,
  now: number,
): Affordable | null | undefined => {
  if (filming(req.model)) return videoQuote(req, remaining)
  if (composing(req.model)) return songQuote(req, remaining)
  let info = req.listing ??
    (req.model == NANO_BANANA
      ? catalogue(now).find((m) => m.name == req.model)
      : undefined)
  if (!info?.modalities?.includes('image') || !info.price) return
  let context = info.context ?? Infinity
  let items = [...req.items, ...req.turnContext ?? []]
  // Reference images use the standard 1,120 tokens per image at default media
  // resolution. Bound other input by bytes, including framed text and tools.
  let references = items.filter((item) => item.kind == 'image')
  let text = items.filter((item) => item.kind != 'image')
  let input = Math.min(
    context,
    references.length * 1120 +
      promptBound(
        { instructions: req.instructions, items: text },
        context,
        req.tools,
      ),
  )
  let tokens = imageTokens(req)
  let dollars = (input * info.price.input +
    tokens * (info.price.image_output ?? IMAGE_OUTPUT_PRICE)) / 1e6
  return dollars <= remaining ? { dollars, tokens } : null
}
