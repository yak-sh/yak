// The app's graph, reached through its worker's binding: reads, writes, the
// guarded writes that let one continuation win, and who may read a row.
import { token } from '@yaks/graph/sha256'
import { owns } from '@yaks/member'
import { type Order, type Patch, type Repository } from './fulfillment.ts'
import { InputError } from './refusal.ts'

export type Store = {
  fetch: (path: string, init?: RequestInit) => Promise<Response>
}

/** A graph answer, or what it failed with: a refusal of the caller's input
 * said to them, anything else thrown with its diagnostics in its cause. */
let checked = async (answer: Response, message: string): Promise<Response> => {
  if (answer.ok) return answer
  let body = await answer.text()
  if (answer.status >= 500) {
    throw new Error(`${message} (${answer.status})`, {
      cause: {
        status: answer.status,
        requestId: answer.headers.get('x-request-id'),
        body,
      },
    })
  }
  throw new InputError(body)
}

/** Whether `caller` may read a row kept for `access`: its owner, or the
 * guest whose instrument started it. */
export let allowed = (
  access: { owner?: string; via?: string },
  caller: { person?: string | null; via?: string | null; browsers?: string[] },
): boolean =>
  owns({ by: access.owner, via: access.via }, {
    by: caller.person,
    via: caller.via,
    browsers: caller.browsers,
  })

export let query = async <T>(store: Store, line: string): Promise<T[]> => {
  let response = await store.fetch(`/query?q=${encodeURIComponent(line)}`)
  return (await checked(response, 'Print graph read failed')).json()
}

export let apply = async (
  store: Store,
  entities: unknown[],
): Promise<void> => {
  let response = await store.fetch('/apply', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ entities }),
  })
  await checked(response, 'Print graph write failed')
}

/** Compare-and-set conflicts mean another continuation already progressed. */
export let compare = async (
  store: Store,
  entities: unknown[],
): Promise<boolean> => {
  let response = await store.fetch('/apply', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ entities }),
  })
  if (response.ok) return true
  let body = response.status === 409 ? await response.clone().json() : null
  if (
    response.status === 409 &&
    (body.error?.name === 'Stale' || body.error === 'Stale')
  ) return false
  await checked(response, 'Print guarded write failed')
  return false
}

export let repository = (store: Store): Repository => ({
  read: async (id) => {
    let [order] = await query<Order>(store, `.entity.eid=${id}`)
    if (!order?.print_order) throw new Error('Print order is missing')
    return order
  },
  patch: (id: string, patch: Patch) =>
    apply(store, [{ entity: { eid: id }, ...patch }]),
  receipt: (id, receipt, previous) =>
    compare(store, [{
      entity: { eid: id },
      print_receipt: receipt,
      $was: {
        print_receipt: {
          status: token(previous?.status),
          changed: token(previous?.changed),
        },
      },
    }]),
  claim: async (id, intent, previous) => {
    let response = await store.fetch('/apply', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        entities: [{
          entity: { eid: id },
          print_submission: intent,
          $was: {
            print_submission: {
              reference: token(previous?.reference),
              attempt: token(previous?.attempt),
            },
          },
        }],
      }),
    })
    if (response.ok) return true
    // Only a compare-and-set loser is expected. A closed graph or malformed
    // write remains a failure and reaches the platform reporter.
    let body = response.status === 409 ? await response.clone().json() : null
    if (
      response.status === 409 &&
      (body.error?.name === 'Stale' || body.error === 'Stale')
    ) return false
    await checked(response, 'Print submission claim failed')
    return false
  },
})
