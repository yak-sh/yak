// Asking a store over its door: one POST, its refusals thrown here as the errors
// they were there, so a code reaches whoever called.
import { Refused, Stale } from '@yaks/graph/errors'
import { stringify } from '@yaks/vocab/wire'
import { Busy, CallError, Interrupted } from './errors.ts'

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
  // A runner puts off the one, and ends a call as cut off for the other.
  if (error == 'Busy') throw new Busy(String(message), Number(rest.after))
  if (error == 'Interrupted') {
    throw new Interrupted(String(message), String(rest.code))
  }
  // A caller tells a refusal from a fault by its class.
  if (error == 'Refused') {
    let { summary: _, ...at } = rest
    throw Object.assign(new Refused(String(message ?? body)), at, {
      status: response.status,
    })
  }
  // A subclass goes by its own name (LandError), so a CallError is told by the
  // code and summary every one of them carries, and keeps that name.
  if (
    typeof rest.code == 'string' &&
    (error == 'CallError' || typeof rest.summary == 'string')
  ) {
    let { code, summary, detail, ask, commands } = rest
    throw Object.assign(
      new CallError(
        code as string,
        String(summary ?? message),
        detail == null ? undefined : String(detail),
      ),
      { name: String(error) },
      ask == null ? {} : { ask },
      commands == null ? {} : { commands },
    )
  }
  throw Object.assign(new Error(String(message ?? body)), rest, {
    name: String(error ?? 'Error'),
    status: response.status,
  })
}

/** Post `body` at a path and read the answer, letting go once `signal`
 * aborts. */
export let posting = (
  go: Go,
): <T>(path: string, body: unknown, signal?: AbortSignal) => Promise<T> =>
async <T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> =>
  await answered(
    await go(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: stringify(body),
      ...signal ? { signal } : {},
    }),
  ) as T
