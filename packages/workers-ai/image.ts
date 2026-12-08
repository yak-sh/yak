// FLUX.1 Schnell's Workers AI binding takes one prompt, not a chat or batch.
// Cloudflare publishes its tile and step rates in the platform pricing table,
// separately from the model's input schema.
import { sizeOf } from '@yaks/blob'
import { fromBase64, sharing, system } from '@yaks/fp'
import { ModelError } from '@yaks/model'
import type { Reading } from './list.ts'

export let schnell = '@cf/black-forest-labs/flux-1-schnell'
let pricing =
  'https://developers.cloudflare.com/workers-ai/platform/pricing/index.md'
type Rate = { tile: number; step: number }

let rates = async (fetcher: typeof fetch): Promise<Rate | null> => {
  let res = await fetcher(pricing)
  if (!res.ok) throw new Error(`Workers AI pricing page says ${res.status}`)
  let units = (await res.text()).split('\n').map((row) => row.split('|')).find(
    ([, name]) => name?.trim().replaceAll('`', '') == schnell,
  )?.[2]?.trim()
  let match = units?.match(
    /^\$(\d+(?:\.\d+)?) per 512(?:\s*(?:x|×)\s*| by )512 tile\s*(?:<br\s*\/?>|,)\s*\$(\d+(?:\.\d+)?) per step$/i,
  )
  if (!match) return null
  let tile = Number(match[1]), step = Number(match[2])
  return Number.isFinite(tile) && Number.isFinite(step) ? { tile, step } : null
}

let pages = new WeakMap<typeof fetch, Map<number, Rate | null>>()
export let schnellRate = (
  fetcher: typeof fetch,
  { clock = system, scope }: Reading,
): Promise<Rate | null> => {
  let page = pages.get(fetcher) ?? new Map()
  pages.set(fetcher, page)
  return sharing(
    page,
    Math.floor(clock.now() / 3_600_000),
    () => rates(fetcher),
    {
      limit: 2,
      scope,
    },
  )
}

export let schnellInput = (
  { prompt, steps = 4, seed, ...rest }: Record<string, unknown>,
) => {
  if (Object.keys(rest).length) {
    throw new ModelError(
      'bad_request',
      'FLUX.1 Schnell takes only prompt, steps and seed',
    )
  }
  if (
    typeof prompt != 'string' || prompt.length > 4096 || !prompt.trim() ||
    [...prompt].length > 2048
  ) {
    throw new ModelError(
      'bad_request',
      'FLUX.1 Schnell needs a prompt of 1–2048 characters',
    )
  }
  if (
    typeof steps != 'number' || !Number.isInteger(steps) || steps < 1 ||
    steps > 8
  ) {
    throw new ModelError('bad_request', 'FLUX.1 Schnell takes 1–8 steps')
  }
  // The binding's example passes a seed. It does not affect the quote.
  if (
    seed !== undefined &&
    (typeof seed != 'number' || !Number.isSafeInteger(seed) || seed < 0)
  ) {
    throw new ModelError(
      'bad_request',
      'FLUX.1 Schnell takes a nonnegative integer seed',
    )
  }
  return { prompt, steps, ...seed === undefined ? {} : { seed } }
}

// Each tile incurs the base rate plus the rate for its diffusion steps.
// Quote the fixed size up front; the caller cannot request a larger image.
export let schnellCost = (
  rate: Rate,
  steps: number,
  { w, h } = { w: 1024, h: 1024 },
) => Math.ceil(w / 512) * Math.ceil(h / 512) * (rate.tile + steps * rate.step)

export let schnellSize = (answer: unknown) => {
  let image = answer && typeof answer == 'object' && 'image' in answer
    ? answer.image
    : null
  if (typeof image != 'string') return
  try {
    return sizeOf(fromBase64(image))
  } catch {
    // A malformed provider reply does not establish the measured cost.
  }
}
