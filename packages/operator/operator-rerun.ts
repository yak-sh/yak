/**
 * An Operator conversation a yaks.app bug stopped, taken up again once the
 * bug is fixed, so the person's work recovers without their asking.
 *
 * Its report names its space as whose stopped work it is (operator-runtime.ts
 * `unfinished`, the tag `rerun`), and the conversation keeps the fault the
 * report was filed under as `stalled{fault}`. The platform tracker's
 * resolution of the bug hands the space the faults its occurrences were
 * filed under (@yaks/tracker/effects `settle`), through the kernel's `Reruns`
 * entrypoint ({@link reruns}) to the space's Operator ({@link rerun}).
 * Each stalled conversation resumes once per bug. App repairs stay on their
 * `error` channel with the same app and occurrence. Other conversations use
 * `fixed`, whose turn tells the person how it ended (operator-channels.ts
 * `FIXED`).
 * The original approval requirements still apply. A conversation keeps its
 * channel and confirmation number (operator-runtime.ts `carrying`). When someone
 * else's words steered the stopped turn, the rerun is marked `heard` too
 * (./operator-steering.ts `steering`).
 */
import { workingAt } from './operator-working.ts'
import { line as q } from '@yaks/query'
import type { Bundle, Comp } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { steered, topOf, transcript } from '@yaks/session'
import type { Explanation } from '@yaks/tracker/resolution'
import type { Directory } from '@yaks/directory/directory'
import type { KernelAsk } from './operator-seat.ts'
import type { OperatorStore } from './operator-store.ts'
import type { Request } from './operator-receive.ts'
import { lastAsked } from './operator-arrival.ts'

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

/** What a fixed bug hands back: the faults its reports of the space's
 * stopped work were filed under, the bug, and how it was fixed. */
export type Rerun = { faults: string[]; bug: string; said?: Explanation }

/** The kernel's side: a space the tracker names, by eid, whose Operator is
 * asked to {@link rerun}; a space gone, or trashed, has nothing to run. */
export let reruns = async (
  dir: Pick<Directory, 'at'>,
  ask: (space: string) => KernelAsk,
  space: string,
  asked: Rerun,
): Promise<void> => {
  let at = await dir.at(space)
  if (!at || at.trashed) return
  let response = await ask(space)('/operator/rerun', asked)
  if (!response.ok) {
    throw Error(
      `the Operator refused a rerun (${response.status}): ${await response
        .text()}`,
    )
  }
  await response.body?.cancel()
}

/** Resume each conversation stalled on one of `faults` and return the new
 * requests. Naming a request by the bug and conversation makes retries safe. */
export let rerun = async (
  store: OperatorStore,
  space: string,
  { faults, bug, said }: Rerun,
): Promise<string[]> => {
  let { receive } = await import('./operator-receive.ts')
  let named = new Set(faults)
  // A store holds few stalled conversations, each until its bug is fixed.
  let stalled = (await store.g.read(q`.stalled .fields=stalled.fault`))
    .filter((b) => named.has(String(comp(b, 'stalled')?.fault)))
  let made: string[] = []
  for (let { entity: { eid: session } } of stalled) {
    let id = derivedEid(`operator-rerun|${bug}|${session}`)
    let top = await topOf(store.g, session)
    // Whose words it carried on, as its newest request says, or the
    // conversation where each came by a channel that keeps none
    // (operator-channels.ts `TAKING`), and the task it works on, where it has
    // one.
    let [[had], newest, held, [link], lines] = await Promise.all([
      store.g.get([id]),
      lastAsked(store.g, top),
      workingAt(store.g, top),
      store.g.read(q`.contains .edge.to=${top}`),
      transcript(store.g, session),
    ])
    let asked = (newest?.asked ?? held) as
      | Request
      | undefined
    let task = comp(link, 'edge')?.from
    if (!had && asked?.person && (asked.space ?? space) == space) {
      let repair = asked.channel == 'error'
      let request: Request = {
        space,
        person: asked.person,
        ...repair
          ? { channel: 'error', app: asked.app, about: asked.about }
          : { channel: 'fixed', about: session },
        ...asked.resume == top ? { resume: top } : {},
        ...task ? { task: String(task) } : {},
        ...asked.administrative ? { administrative: true } : {},
      }
      let cause = said?.cause || 'It was not explained.'
      let text = repair
        ? 'The platform problem that interrupted this repair is fixed. ' +
          'Check what already ran and finish the repair. ' +
          'Only contact the member if you need them to act. ' +
          'The platform reported this cause. ' + cause
        : cause
      await receive(store, request, text, {
        id,
        title: 'Taken up again: yaks.app fixed what stopped it',
        heard: steered(lines, request.person),
      })
      made.push(id)
    }
    await store.g.apply([{ entity: { eid: session }, stalled: null }], {
      trusted: true,
    })
  }
  return made
}
