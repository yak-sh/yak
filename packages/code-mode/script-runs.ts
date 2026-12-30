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

/** Log that `call`'s script is about to do `what`, the first thing that may
 * change state and so keeps it from being run again. */
export let marking = (call: string, what: string): void =>
  console.info('yak script may change', { call, what })

/** Take up a cut-off call again: its new attempt, or nothing where its script
 * may have changed something, was already run again, or left no record, which
 * `declined` hears. */
export let again = async (
  { store, by }: RunStore,
  call: Eid,
  declined: (why: string) => void = () => {},
): Promise<string | undefined> => {
  let [row] = await store.read(line`.entity.eid=${call}&.script_run`) as (
    | Bundle
    | undefined
  )[]
  let run = row?.script_run as Run | undefined
  if (!run?.attempt) return void declined('no record')
  if (run.attempt != call) return void declined('already run again')
  if (run.changed) return void declined(`may have changed at ${run.changed}`)
  let attempt = mint()
  try {
    await store.apply([{
      entity: { eid: call },
      script_run: { attempt },
      $was: { script_run: { attempt: token(call), changed: null } },
    }], by)
  } catch (error) {
    if (error instanceof Stale) return void declined('taken up elsewhere')
    throw error
  }
  return attempt
}
