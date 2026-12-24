// The asking end of ./routes.ts, exported as `@yaks/spawn/remote`: a host with
// a `fetch` that reaches another machine (a tunnel, a private network) asks it
// to run an agent, to tell one it asked for something, and to stop it. What crosses is said here once
// for both ends. Nothing here reads a disk or starts a process, so a Worker
// imports it.

import { refuse } from '@yaks/tools/arguments'

/** Where another host asks this machine for an agent. */
export const PATH = '/session/spawn'

/** Where another host asks this machine to stop an agent it asked for. */
export const STOP = '/session/stop'

/** Where another host says something to an agent it asked for. */
export const SEND = '/session/send'

/** What another host sends: what the agent is to do, a short name for it, and
 * the model, by a name this machine knows, where it is not the provider's
 * own. */
export type Asked = { brief: string; title?: string; model?: string }

/** What this machine answers: the task it filed the brief as and the session
 * running it, each by eid and short id, the machine, by its own name, and
 * the model the run uses, by its name, where the run names one. */
export type Spawned = {
  task: string
  session: string
  names: { task: string; session: string }
  machine: string
  model?: string
}

/** What another host sends to stop a run: its session, by eid here. */
export type Stopping = { session: string }

/** What another host sends to say something to a run: its session, by eid
 * here, the words, and a `key` naming them, so words sent again are said
 * once. */
export type Telling = { session: string; text: string; key: string }

let post = (
  reached: typeof fetch,
  path: string,
  body: Asked | Stopping | Telling,
) =>
  reached('http://machine' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

/**
 * Ask the machine `reached` goes to for an agent on a brief. A machine that
 * started none is refused as `machine`, with what it said.
 *
 * ```ts
 * import { spawnThere } from '@yaks/spawn/remote'
 * import { equal } from '@yaks/testing'
 * let answer = (status: number, body: object): typeof fetch => () =>
 *   Promise.resolve(Response.json(body, { status }))
 * let run = { task: 't', session: 's', names: { task: 'T-1', session: 'S-1' }, machine: 'mbp' }
 * equal(await spawnThere(answer(200, run), { brief: 'Go.' }), run)
 * let refused = await spawnThere(
 *   answer(403, { error: { message: 'nobody asks' } }),
 *   { brief: 'Go.' },
 * ).catch((e) => e.message)
 * equal(refused, 'Your machine did not start the helper (403): nobody asks')
 * ```
 */
export let spawnThere = async (
  reached: typeof fetch,
  asked: Asked,
): Promise<Spawned> => {
  let r = await post(reached, PATH, asked)
  let said = await r.json().catch(() => ({})) as
    & Partial<Spawned>
    & { error?: { message?: string } }
  if (!r.ok || !said.task || !said.session) {
    throw refuse(
      'machine',
      `Your machine did not start the helper (${r.status}): ${
        said.error?.message ?? 'it said nothing more'
      }`,
    )
  }
  return {
    ...said,
    names: {
      task: said.names?.task ?? said.task,
      session: said.names?.session ?? said.session,
    },
  } as Spawned
}

/** Ask the machine `reached` goes to to stop the run `session`, called `name`
 * in the error thrown where it does not. */
export let stopThere = async (
  reached: typeof fetch,
  session: string,
  name: string = session,
): Promise<void> => {
  let r = await post(reached, STOP, { session })
  if (r.ok) return void await r.body?.cancel()
  throw new Error(
    `The machine did not stop ${name} (${r.status}): ${await r.text()}`,
  )
}

/** Say `text` to the run `session` on the machine `reached` goes to, called
 * `name` in the error thrown where it does not take the words. `key` names
 * them: sent again, they are said once. */
export let tellThere = async (
  reached: typeof fetch,
  told: Telling,
  name: string = told.session,
): Promise<void> => {
  let r = await post(reached, SEND, told)
  if (r.ok) return void await r.body?.cancel()
  throw new Error(
    `The machine did not tell ${name} (${r.status}): ${await r.text()}`,
  )
}
