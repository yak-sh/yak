/**
 * An Operator conversation a yaks.app bug stopped, taken up again once the
 * bug is fixed, so the person's work recovers without their asking.
 *
 * Its report names its space as whose stopped work it is (operator.ts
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
 * channel and confirmation number (operator.ts `carrying`). When someone
 * else's words steered the stopped turn, the rerun is marked `heard` too
 * (operator-approvals.ts `steering`).
 */
import { line as q } from '@yaks/query'
import type { Bundle, Comp } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { enqueue } from '@yaks/effects'
import { steered, topOf, transcript } from '@yaks/session'
import type { Explanation } from '@yaks/tracker/resolution'
import type { OperatorStore } from '@yaks/platform/operator-store'
import type { Env } from './env.ts'
import type { Request } from './operator-channels.ts'

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

/** What a fixed bug hands back: the faults its reports of the space's
 * stopped work were filed under, the bug, and how it was fixed. */
export type Rerun = { faults: string[]; bug: string; said?: Explanation }

/** Resume each conversation stalled on one of `faults` and return the new
 * requests. Naming a request by the bug and conversation makes retries safe. */
export let rerun = async (
  store: OperatorStore,
  space: string,
  { faults, bug, said }: Rerun,
): Promise<string[]> => {
  let { receive } = await import('./operator-channels.ts')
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
    let [[had], [newest], [held], [link], lines] = await Promise.all([
      store.g.get([id]),
      store.g.read(
        q`.operator_request.session=${top} .order=-created.at .limit=1 .fields=operator_request`,
      ),
      store.g.get([top], ['operator_session']),
      store.g.read(q`.contains .edge.to=${top}`),
      transcript(store.g, session),
    ])
    let asked = (newest?.operator_request ?? held?.operator_session) as
      | Request
      | undefined
    let task = comp(link, 'edge')?.from
    if (!had && asked?.person && asked.space == space) {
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
      await enqueue(store.g, 'operator_receive', id)
      made.push(id)
    }
    await store.g.apply([{ entity: { eid: session }, stalled: null }], {
      trusted: true,
    })
  }
  return made
}

/** The kernel's side: a space the tracker names, by eid, whose Operator is
 * asked to {@link rerun}; a space gone, or trashed, has nothing to run. */
export let reruns = async (
  env: Env,
  space: string,
  asked: Rerun,
): Promise<void> => {
  let { directoryOf } = await import('./directory.ts')
  let at = await directoryOf(env.STORE).at(space)
  if (!at || at.trashed) return
  let { builderOf, SPACE } = await import('./build-door.ts')
  let response = await builderOf(env, space)(() =>
    new Request('https://builder/operator/rerun', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-yak-kernel': '1',
        [SPACE]: space,
      },
      body: JSON.stringify(asked),
    })
  )
  if (!response.ok) {
    throw Error(
      `the Operator refused a rerun (${response.status}): ${await response
        .text()}`,
    )
  }
  await response.body?.cancel()
}
