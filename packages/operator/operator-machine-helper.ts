// A helper on its person's own machine: the child of a chat that stands here
// for a run asked of the machine (@yaks/spawn/remote), holding the brief and
// where it went (`operator_machine`), which no runner here takes up. The
// machine's word about that task, which its run's report knocks the
// conversation with (@yaks/tunnel/effects), is the helper's answer
// ({@link machineReport}). Words given the helper here, a comment on its task
// or a note from another session, are said to the run there
// ({@link tellOnMachine}), and a stop of the helper here, however it came,
// stops the run there ({@link stopOnMachine}).
import { type Working, workingRow } from './operator-working.ts'
import { line } from '@yaks/query'
import type { Bundle, Comp } from '@yaks/graph'
import { derivedEid, identityEid } from '@yaks/graph/identity'
import { MACHINE, MACHINE_ONLY } from '@yaks/model/machine'
import {
  assign,
  atRest,
  briefTask,
  deliverChild,
  entryStatus,
  kept,
  textOf,
} from '@yaks/session'
import { refuse } from '@yaks/tools/arguments'
import {
  type Asked,
  spawnThere,
  stopThere,
  tellThere,
} from '@yaks/spawn/remote'
import { cameBy } from './operator-source.ts'
import type { OperatorStore } from './operator-store.ts'

/** A run asked of the machine `reached`, and the child of the chat `parent`
 * that stands for it here, answered with its session and what the machine
 * calls the run. `scope` is what the chat works with, which the helper
 * does too. */
export let helperOnMachine = async (
  { g }: Pick<OperatorStore, 'g'>,
  reached: typeof fetch,
  { space, parent, scope, report, task, made, ...asked }: Asked & {
    /** the task here it works, else one is made of its brief */
    task?: string
    /** what a task made of its brief carries beside the words */
    made?: Omit<Bundle, 'entity'>
    space: string
    parent: string
    scope?: Working
    report?: 'resume' | 'record'
  },
): Promise<{ session: string; names: string }> => {
  let session = crypto.randomUUID()
  let work = task ?? briefTask(session)
  // Looked at before the machine is asked, so a task somebody is on starts
  // nothing there.
  let [on] = task ? await g.get([task], ['claim']) : []
  let holder = (on?.claim as Comp | undefined)?.session
  if (holder && !await atRest(g, String(holder), work)) {
    throw refuse('claimed', `Session ${holder} is working on that task.`)
  }
  let run: Awaited<ReturnType<typeof spawnThere>> | undefined
  let names = ''
  try {
    await assign(g, {
      session,
      input: derivedEid(`${session}:input`),
      task: {
        entity: { eid: work },
        ...task ? {} : {
          task: {},
          doc: {
            title: asked.title || asked.brief.split('\n', 1)[0].slice(0, 80),
            body: asked.brief,
          },
          ...made,
        },
      },
      files: !task,
      opens: asked.brief,
      parent,
      choose: async () => {
        run = await spawnThere(reached, asked)
        names = `${run.names.task} ${run.names.session}`
        return {
          session: {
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
          input: { entry: { from: 'your parent session' } },
          rows: report != 'record'
            ? [{ entity: { eid: parent }, completed: null }]
            : [],
        }
      },
    })
  } catch (error) {
    // Nothing here stands for the run, so it does not go on there.
    if (run) await stopThere(reached, run.session, names)
    throw error
  }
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
  let [row] = await store.g.get([session])
  if (row) await kept(store.g, row)
  await deliverChild(store.g, session)
  return session
}

/** Where a helper runs, where that is its person's own machine
 * (`operator_machine`). */
export let machineOf = async (
  g: Pick<OperatorStore['g'], 'get'>,
  session: string,
): Promise<Comp | undefined> =>
  (session ? await g.get([session], ['operator_machine']) : [])[0]
    ?.operator_machine as Comp | undefined

/** Whether a session is answered on its person's own machine: a helper there,
 * or a run whose newest input asks their machine's models. The input says it,
 * since an ask can be given to a hosted model for one turn. Only that person
 * gives it words. */
export let onOwnMachine = async (
  g: Pick<OperatorStore['g'], 'get' | 'read'>,
  session: string,
): Promise<boolean> => {
  if (await machineOf(g, session)) return true
  let [said] = await g.read(
    line`.entry.session=${session}&.using&!ask&.order=-entry.seq&.limit=1&.fields=using.provider`,
  )
  let provider = (said?.using as Comp | undefined)?.provider
  return [MACHINE, MACHINE_ONLY].some((name) =>
    provider == identityEid('provider', [name])
  )
}

// The machine a helper runs on, as `reach` finds it for that helper, for what
// is asked of its run there (`to`).
let reaching = async (
  reach: (session: string) => Promise<typeof fetch | null>,
  session: string,
  on: Comp,
  to: string,
) => {
  let reached = await reach(session)
  if (reached) return reached
  throw new Error(`No machine reaches helper ${session} to ${to} ${on.names}`)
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
  let on = await machineOf(store.g, session)
  if (!on) return
  let reached = await reaching(reach, session, on, 'stop')
  await stopThere(reached, String(on.session), String(on.names))
}

/**
 * Words given a helper on a machine (the input `said`), said to its run there
 * with the framing they came in (@yaks/spawn/remote `tellThere`), as
 * {@link stopOnMachine} stops one. The input names them, so words tried again
 * are said once. A helper stopped since is told nothing, which would start its
 * run again.
 */
export let tellOnMachine = async (
  store: Pick<OperatorStore, 'g'>,
  reach: (session: string) => Promise<typeof fetch | null>,
  said: string,
) => {
  let [entry] = await store.g.get([said])
  let session = String((entry?.entry as Comp | undefined)?.session ?? '')
  let on = await machineOf(store.g, session)
  if (!on || await entryStatus(store.g, session) == 'stopped') return
  let reached = await reaching(reach, session, on, 'tell')
  await tellThere(reached, {
    session: String(on.session),
    text: (cameBy(entry).framing ?? '') + textOf(entry),
    key: said,
  }, String(on.names))
}
