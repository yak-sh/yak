// The kernel-only doors onto a Store's kept writes and its effect runs. A
// reset can leave an interrupted write to inspect and explicitly retry after
// its cause is fixed, and a run can be left failed the same way.
import type { Door } from '@yaks/durable-object/door'
import { KERNEL } from './meta.ts'
import { rejected } from '@yaks/tools/arguments'
import { carries } from '@yaks/secrets'

export type Write = {
  seq: number
  kernel: boolean
  at: string
  state: string
  tries: number
  /** 1 once store_retry asked for it again, so its outcome is kept */
  audit?: number
  why?: string
  body?: string
  idempotency_key?: string
  answer?: string
  status?: number
}

let asked = (
  store: Door,
  path: string,
  method = 'GET',
  replayable = true,
) => {
  return store.consume(
    path,
    async (r) => {
      let body = await r.json() as
        | Write[]
        | { writes: Write[]; seq: number }
        | {
          message?: string
        }
      if (!r.ok) {
        throw rejected(r.status, 'message' in body ? body.message ?? '' : '')
      }
      return body
    },
    { method },
    KERNEL,
    { replayable },
  )
}

export let inspect = async (
  store: Door,
  seq?: number,
  recent = false,
): Promise<Write[]> => {
  let query = new URLSearchParams()
  if (seq != null) query.set('seq', String(seq))
  if (recent) query.set('recent', '1')
  return await asked(store, `/writes?${query}`) as Write[]
}

export let retry = async (store: Door, seq: number): Promise<Write[]> =>
  (await asked(store, `/writes?seq=${seq}`, 'POST', false) as {
    writes: Write[]
  }).writes

/** Put the failed effect runs `of` names (a handler, or one run's id) back to
 * pending with a fresh allowance, and say how many. */
export let retryEffects = async (store: Door, of: string): Promise<number> =>
  (await asked(
    store,
    `/effects?${new URLSearchParams({ of })}`,
    'POST',
    false,
  ) as unknown as { retried: number }).retried

/**
 * Kept writes as store_writes and store_retry say them, one line each, with
 * every field their data carries; a write named by its seq adds its key, its
 * body and its outcome. Some hosts show their model only these words.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let at = '2026-10-13T12:00:00Z'
 * assertEquals(
 *   said([{ seq: 3, kernel: true, at, state: 'interrupted', tries: 1 }]),
 *   `3: interrupted, 1 attempt, ${at}, sent by the platform`,
 * )
 * ```
 */
export let said = (rows: Write[], whole = false) =>
  rows.map((r) =>
    `${r.seq}: ${r.state}, ${r.tries} ${
      r.tries == 1 ? 'attempt' : 'attempts'
    }, ${r.at}${r.kernel ? ', sent by the platform' : ''}${
      r.audit ? ', retried by store_retry' : ''
    }${!whole && r.status != null ? `, answered ${r.status}` : ''}${
      r.why ? ` — ${r.why}` : ''
    }${
      whole
        ? `${
          r.idempotency_key ? `\nIdempotency key: ${r.idempotency_key}` : ''
        }\nOriginal body:\n${r.body ?? ''}\nOutcome (${
          r.status ?? 'pending'
        }):\n${r.answer ?? ''}`
        : ''
    }`
  ).join('\n')

/** Whether a body carries a secret's value (@yaks/secrets `carries`). The log
 * keeps none: a key is kept nowhere but the vault. A body that mentions a
 * secret and cannot be read is taken to carry one. */
export let keyed = (body: string): boolean => {
  if (!body.includes('secret')) return false
  try {
    let said = JSON.parse(body)
    return carries(Array.isArray(said) ? said : said?.entities)
  } catch {
    return true
  }
}
