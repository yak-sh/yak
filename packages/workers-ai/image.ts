// FLUX.1 Schnell's Workers AI binding takes one prompt, not a chat or batch.
// Cloudflare publishes its tile and step rates in the platform pricing table,
// separately from the model's input schema.
import { sizeOf } from '@yaks/blob'
import { fromBase64, sharing, system } from '@yaks/fp'
import { ModelError } from '@yaks/model'
import type { Reading } from './list.ts'
import { docs, type Heard } from './outside.ts'

export let schnell = '@cf/black-forest-labs/flux-1-schnell'
type Rate = { tile: number; step: number }

let rates = async (
  fetcher: typeof fetch,
  heard: Heard,
): Promise<Rate | null> => {
  let what = 'Workers AI pricing page'
  let page = await docs('workers-ai/platform/pricing', what, fetcher, heard)
  if (page == null) throw new Error(`${what} says 404`)
  let units = page.split('\n').map((row) => row.split('|')).find(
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
  { clock = system, scope, observe }: Reading,
): Promise<Rate | null> => {
  let page = pages.get(fetcher) ?? new Map()
  pages.set(fetcher, page)
  return sharing(
    page,
    Math.floor(clock.now() / 3_600_000),
    () => rates(fetcher, { clock, observe }),
    {
      limit: 2,
      scope,
    },
  )
}

export let schnellInput = (
  { prompt, steps = 4, ...rest }: Record<string, unknown>,
) => {
  if (Object.keys(rest).length) {
    throw new ModelError(
      'bad_request',
      'FLUX.1 Schnell takes only prompt and steps',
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
  return { prompt, steps }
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
