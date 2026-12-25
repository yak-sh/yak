// Speech returns bytes without usage. Its generation metadata is the billed
// amount, not a character or audio-token estimate. Metadata may lag the bytes;
// only the lookup retries, never the paid generation.
import { sleep } from '@yaks/fp'
import { ModelError } from '@yaks/model'
import {
  asking,
  type Observe,
  passes,
  reached,
  refusedBy,
} from '@yaks/model/asking'

// Generation metadata for speech lands seconds after the bytes.
let LAG = 20_000

let obj = (value: unknown): Record<string, unknown> =>
  value != null && typeof value == 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {}

export let generationCost = async (
  id: string,
  options: {
    key: () => string | Promise<string>
    fetch?: typeof fetch
    signal?: AbortSignal
    observe?: Observe
  },
): Promise<number> => {
  let deadline = Date.now() + LAG
  let headers = { authorization: 'Bearer ' + await options.key() }
  // Each ask goes once: this loop waits for the cost to be known, and a
  // failure on the way is one more moment it is not.
  for (let attempt = 0;; attempt++) {
    options.signal?.throwIfAborted()
    let status: number | undefined, again = true
    let cost = await asking(
      {
        service: 'openrouter',
        name: 'generation cost',
        attemptTimeout: Math.max(1, deadline - Date.now()),
      },
      async (signal) => {
        let response = await reached(
          options.fetch ?? fetch,
          'https://openrouter.ai/api/v1/generation?id=' +
            encodeURIComponent(id),
          { headers, signal },
          'OpenRouter generation cost failed',
        )
        status = response.status
        if (response.ok) return obj(obj(await response.json()).data).total_cost
        await response.body?.cancel()
        // Not known yet.
        if (status == 404) return
        throw refusedBy(status, `OpenRouter generation says ${status}`)
      },
      { signal: options.signal, observe: options.observe },
    ).catch((error) => {
      options.signal?.throwIfAborted()
      if (!(error instanceof ModelError)) throw error
      again = passes(error)
    })
    if (typeof cost == 'number' && Number.isFinite(cost) && cost >= 0) {
      return cost
    }
    let wait = Math.min(250 * 2 ** attempt, 1500)
    if (!again || Date.now() + wait >= deadline) {
      throw new ModelError(
        'cost_response',
        `OpenRouter returned no cost for ${id} (${status ?? 'no answer'})`,
      )
    }
    await sleep(wait, options.signal)
  }
}
