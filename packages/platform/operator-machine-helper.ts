// A helper on its person's own machine: the child of a chat that stands here
// for a run asked of the machine (@yaks/spawn/remote), holding the brief and
// where it went (`operator_machine`), which no runner here takes up. The
// machine's word about that task, which its run's report knocks the
// conversation with (@yaks/tunnel/effects), is the helper's answer
// ({@link machineReport}), and a stop of the helper here, however it came,
// stops the run there ({@link stopOnMachine}).
import { type Working, workingRow } from './operator-working.ts'
import { line } from '@yaks/query'
import type { Comp } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { deliverChild } from '@yaks/session'
import { type Asked, spawnThere, stopThere } from '@yaks/spawn/remote'
import type { OperatorStore } from './operator-store.ts'

/** A run asked of the machine `reached`, and the child of the chat `parent`
 * that stands for it here, answered with its session and what the machine
 * calls the run. `scope` is what the chat works with, which the helper
 * does too. */
export let helperOnMachine = async (
  { g }: Pick<OperatorStore, 'g'>,
  reached: typeof fetch,
  { space, parent, scope, report, ...asked }: Asked & {
    space: string
    parent: string
    scope?: Working
    report?: 'resume' | 'record'
  },
): Promise<{ session: string; names: string }> => {
  let run = await spawnThere(reached, asked)
  let session = crypto.randomUUID()
  let names = `${run.names.task} ${run.names.session}`
  await g.apply([
    {
      entity: { eid: session },
      session: { id: session },
      spawned: { parent, notice: true, ...report ? { report } : {} },
      ...scope ? workingRow({ ...scope, conversation: undefined }) : {},
      operator_machine: {
        space,
        task: run.task,
        session: run.session,
        names,
        ...run.machine ? { machine: run.machine } : {},
        ...run.model ? { model: run.model } : {},
      },
      ...asked.title ? { doc: { title: asked.title } } : {},
    },
    {
      entity: { eid: derivedEid(`${session}:input`) },
      entry: { session, from: 'your parent session' },
      content: { body: asked.brief },
    },
    ...report != 'record' ? [{ entity: { eid: parent }, completed: null }] : [],
  ], { trusted: true })
  return { session, names }
}

/**
 * What a machine said about `about` (`text`, the knock `key` names), as the
 * report of the helper here that runs as that task there ({@link helperOnMachine}):
 * its answer, which reaches its chat as every helper's does. Answers the
 * helper, or nothing where no helper runs as `about`, which leaves the words
 * to whatever else takes in a machine's word.
 */
export let machineReport = async (
  store: Pick<OperatorStore, 'g'>,
  told: {
    person: string
    about?: string
    text: string
    key: string
    outcome?: string
  },
): Promise<string | undefined> => {
  if (!told.about) return
  let [helper] = await store.g.read(
    line`.operator_machine.task=${told.about}&(.works_for.person=${told.person}|.operator_session.person=${told.person})&.spawned&.fields=spawned.report`,
  )
  if (!helper) return
  let session = helper.entity.eid
  await store.g.apply([
    ...told.outcome != 'settled' &&
        (helper.spawned as Comp | undefined)?.report == 'record'
      ? [{ entity: helper.entity, spawned: { report: 'resume' } }]
      : [],
    {
      entity: { eid: derivedEid(`operator-machine-report|${told.key}`) },
      entry: { session },
      content: { body: told.text },
      output: { source: derivedEid(`${session}:input`) },
      ...told.outcome == 'failed' ? { failed: { reason: told.text } } : {},
    },
  ], { trusted: true })
  await deliverChild(store.g, session)
  return session
}

/**
 * The run on its machine of the helper a stop entry (`stop`) ends, asked to
 * stop there (@yaks/spawn/remote `stopThere`), through the machine
 * `reach` finds for the helper as it found it to start the run: nothing where
 * the stopped session is no machine's helper. A machine that cannot be
 * reached, or does not stop the run, fails the effect, which tries again and
 * is reported.
 */
export let stopOnMachine = async (
  store: Pick<OperatorStore, 'g'>,
  reach: (session: string) => Promise<typeof fetch | null>,
  stop: string,
) => {
  let [entry] = await store.g.get([stop], ['entry'])
  let session = String((entry?.entry as Comp | undefined)?.session ?? '')
  let [helper] = session
    ? await store.g.get([session], ['operator_machine'])
    : []
  let on = helper?.operator_machine as Comp | undefined
  if (!on) return
  let reached = await reach(session)
  if (!reached) {
    throw new Error(`No machine reaches helper ${session} to stop ${on.names}`)
  }
  await stopThere(reached, String(on.session), String(on.names))
}
