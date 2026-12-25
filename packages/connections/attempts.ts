// An attempt a person begins here and an outside service finishes: they are
// sent to its sign-in page with a random `state`, and it sends them back with
// that `state` to a door at the apex. What the door needs to finish (who
// began it, for which space, the page to bring them back to) waits in the
// vault under the `state`, never in the browser: the return may land in
// another browser, and nothing it carries is believed but the `state`. It is
// taken on the way in, so it finishes once.
//
// connections.ts holds a connection's sign-in this way, and sell.ts a seller
// connecting the payment account they already have.
import { reveal, sealed, secretEid, unsealed } from '@yaks/secrets'
import { KERNEL, type Meta } from '@yaks/platform/meta'
import { type Vaulting, vaultOf } from './vault.ts'

// The vault's name for an attempt of one kind waiting on its return.
let nameOf = (kind: string, state: string) => `${kind}:${state}`

/** Attempts kept in one host's vault. */
export type Attempts<E extends Vaulting> = {
  hold: (env: E, kind: string, state: string, value: unknown) => Promise<void>
  take: <T>(env: E, kind: string, state: string | null) => Promise<T | null>
  waiting: <T>(env: E, kind: string, state: string) => Promise<T | null>
  finish: <T, R>(
    env: E,
    kind: string,
    state: string | null,
    run: (value: T) => Promise<R>,
  ) => Promise<R | null>
}

/** Bind attempts to a host's directory. */
export let attempts = <E extends Vaulting>(
  meta: (env: E) => Meta,
): Attempts<E> => {
  /** Keep what an attempt of `kind` needs to finish until its return names
   * `state`. */
  let hold = async (
    env: E,
    kind: string,
    state: string,
    value: unknown,
  ) => {
    await meta(env).apply(
      [sealed(nameOf(kind, state), JSON.stringify(value))],
      KERNEL,
    )
  }

  /** What an attempt of `kind` was held with, taken so no other return can
   * finish it; null for a `state` that names none, or one already taken. */
  let take = async <T>(
    env: E,
    kind: string,
    state: string | null,
  ): Promise<T | null> =>
    await finish<T, T>(env, kind, state, (value) => Promise.resolve(value))

  /** Read a held attempt before the person confirms it. */
  let waiting = async <T>(
    env: E,
    kind: string,
    state: string,
  ): Promise<T | null> => {
    let text = await reveal(vaultOf(env), nameOf(kind, state), {
      env: () => undefined,
    })
    return text ? JSON.parse(text) as T : null
  }

  /** Finish an attempt once, keeping it available if the write fails. */
  let finish = async <T, R>(
    env: E,
    kind: string,
    state: string | null,
    run: (value: T) => Promise<R>,
  ): Promise<R | null> => {
    if (!state) return null
    let name = nameOf(kind, state)
    let vault = vaultOf(env)
    return await vault.lock(secretEid(name), async () => {
      let value = await waiting<T>(env, kind, state)
      if (value == null) return null
      let out = await run(value)
      await meta(env).apply(unsealed(name), KERNEL)
      return out
    })
  }

  return { hold, take, waiting, finish }
}
