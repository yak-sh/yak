// An app Worker's Store, reached through the binding yaks.app gives it
// (`env.APP`): reads, writes, and the guarded writes that let one of two
// racing continuations win. A refusal of the caller's input is a `Refusal`
// to say to them; anything else throws with its diagnostics in its cause.
import type { Bundle } from '@yaks/graph'
import { STATUS } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'

/** The binding a Worker reaches its Store and the platform's doors through. */
export type Binding = {
  fetch(path: string, init?: RequestInit): Promise<Response>
}

/** A no to say to the caller, at an HTTP status (422 unless given). */
export class Refusal extends Error {
  /** @param message what to tell the caller
   * @param status the status to answer with */
  constructor(message: string, public status = 422) {
    super(message)
  }
}

/** A door's answer, or what it failed with: below 500 a {@link Refusal} in
 * the door's words, else an error named by `message` (so failures group by
 * it), with the status, request id and body in its cause. */
export let answered = async (
  answer: Response,
  message = 'yaks.app request failed',
): Promise<Response> => {
  if (answer.ok) return answer
  let body = await answer.text()
  if (answer.status < 500) throw new Refusal(body, answer.status)
  throw new Error(`${message} (${answer.status})`, {
    cause: {
      status: answer.status,
      requestId: answer.headers.get('x-request-id'),
      body,
    },
  })
}

/** A door's JSON answer ({@link answered}). */
export let json = async <T>(answer: Response, message?: string): Promise<T> =>
  (await answered(answer, message)).json()

/** A Worker's Store. */
export type Store = {
  /** The rows a query line matches. */
  query<T = Bundle>(line: string): Promise<T[]>
  /** Apply bundles; answers what was applied. */
  apply(entities: unknown[]): Promise<{ bundles: Bundle[] }>
  /** Apply bundles that carry `$was`: false when another write moved a
   * guarded property first. */
  guarded(entities: unknown[]): Promise<boolean>
}

let post = (binding: Binding, entities: unknown[]) =>
  binding.fetch('/apply', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ entities }),
  })

let stale = async (answer: Response) => {
  if (answer.status !== STATUS.Stale) return false
  let body = await answer.clone().json().catch(() => null)
  return body?.error === 'Stale' || body?.error?.name === 'Stale'
}

/** The Store behind `binding`.
 *
 * ```ts
 * import { store } from '@yaks/store'
 * let books = await store({ fetch: async () => Response.json([]) })
 *   .query('.book')
 * books // []
 * ```
 */
export let store = (binding: Binding): Store => ({
  query: async <T>(line: string) =>
    json<T[]>(
      await binding.fetch('/query?q=' + encodeURIComponent(line)),
      'Store read failed',
    ),
  apply: async (entities) => {
    let answer = await answered(
      await post(binding, entities),
      'Store write failed',
    )
    let body = await answer.text()
    return body ? JSON.parse(body) : { bundles: [] }
  },
  guarded: async (entities) => {
    let answer = await post(binding, entities)
    if (answer.ok) return true
    if (await stale(answer)) return false
    await answered(answer, 'Store guarded write failed')
    return false
  },
})

/** The `$was` that guards a write on `row`'s present `components`: each
 * property's token, so the write applies only while none has moved. */
export let was = (
  row: Record<string, unknown>,
  components: string[],
): Record<string, Record<string, string | null>> =>
  Object.fromEntries(
    components.filter((name) => row[name]).map((name) => [
      name,
      Object.fromEntries(
        Object.entries(row[name] as Record<string, unknown>).map((
          [key, value],
        ) => [key, token(value)]),
      ),
    ]),
  )

/** An entity id a caller sent: a UUID or a SHA, else a {@link Refusal}. */
export let identifier = (id: unknown): string => {
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$|^[a-f0-9]{64}$/i.test(id)) {
    throw new Refusal('That is not available.', 403)
  }
  return id
}
