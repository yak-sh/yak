// Asking a store over its door: one POST, its refusals thrown here as the errors
// they were there, so a code reaches whoever called.
import { Refused, Stale } from '@yaks/graph/errors'
import { stringify } from '@yaks/vocab/wire'
import { CallError } from './errors.ts'

/** Carries a request to a store with whatever makes it trust the asker. */
export type Go = (path: string, init: RequestInit) => Promise<Response>

let answered = async (response: Response) => {
  let body = await response.text()
  if (response.ok) return JSON.parse(body)
  let said: Record<string, unknown> = {}
  try {
    said = JSON.parse(body) ?? {}
  } catch { /* not a refusal's JSON: said as it came */ }
  let { error, message, ...rest } = said
  if (error == 'Stale') {
    throw new Stale(
      String(rest.eid),
      String(rest.comp),
      String(rest.prop),
      rest.current,
    )
  }
  if (error == 'CallError' && typeof rest.code == 'string') {
    throw new CallError(
      rest.code,
      String(rest.summary ?? message),
      rest.detail == null ? undefined : String(rest.detail),
    )
  }
  // A caller tells a refusal from a fault by its class.
  if (error == 'Refused') {
    let { summary: _, ...at } = rest
    throw Object.assign(new Refused(String(message ?? body)), at, {
      status: response.status,
    })
  }
  throw Object.assign(new Error(String(message ?? body)), rest, {
    name: String(error ?? 'Error'),
    status: response.status,
  })
}

/** Post `body` at a path and read the answer. */
export let posting =
  (go: Go): <T>(path: string, body: unknown) => Promise<T> =>
  async <T>(path: string, body: unknown): Promise<T> =>
    await answered(
      await go(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: stringify(body),
      }),
    ) as T
