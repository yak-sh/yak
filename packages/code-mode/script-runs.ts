// What a call keeps of the script it ran, so a script cut off by a restart can
// be run again when it had changed nothing: `script_run{attempt, changed}` on
// the call itself. The first attempt goes by the call's own id, and `changed`
// is written before the first thing it does that may change state. A call is
// taken up again once, under a new attempt, which stops the old one, wherever
// it still runs, from changing anything.
import { type Bundle, type Eid, mint, Stale } from '@yaks/graph'
import { token } from '@yaks/graph/sha256'
import { line } from '@yaks/query'
import type { ReplStore } from './repl-rows.ts'

/** The graph a call is recorded in, and who its script's marks are by. */
export type RunStore = { store: ReplStore; by: string }

type Run = { attempt?: string; changed?: string }

/** Record that `call`'s script starts, and answer its attempt. */
export let began = async (
  { store, by }: RunStore,
  call: Eid,
): Promise<string> => {
  await store.apply([{
    entity: { eid: call },
    script_run: { attempt: call },
  }], by)
  return call
}

/** Record that `attempt` is about to do what may change state. It throws where
 * the call has been taken up by another attempt: this one may do no more. */
export let changing = async (
  { store, by }: RunStore,
  call: Eid,
  attempt: string,
  now: number,
): Promise<void> => {
  await store.apply([{
    entity: { eid: call },
    script_run: { changed: new Date(now).toISOString() },
    $was: { script_run: { attempt: token(attempt) } },
  }], by)
}

/** Take up a cut-off call again: its new attempt, or nothing where its script
 * may have changed something, was already run again, or left no record. */
export let again = async (
  { store, by }: RunStore,
  call: Eid,
): Promise<string | undefined> => {
  let [row] = await store.read(line`.entity.eid=${call}&.script_run`) as (
    | Bundle
    | undefined
  )[]
  let run = row?.script_run as Run | undefined
  if (run?.attempt != call || run.changed) return
  let attempt = mint()
  try {
    await store.apply([{
      entity: { eid: call },
      script_run: { attempt },
      $was: { script_run: { attempt: token(call), changed: null } },
    }], by)
  } catch (error) {
    if (error instanceof Stale) return
    throw error
  }
  return attempt
}
