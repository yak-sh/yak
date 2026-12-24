// A tool called from inside the host as a named actor: what a route or a duty
// asks of this package's own tools, recorded like any other call.

import type { Actor, Bundle, Comp, Eid } from '@yaks/graph'
import { mint } from '@yaks/graph/identity'
import type { Runner } from '@yaks/tools'
import { answerOf, faultOf, toolEid } from '@yaks/tools/result'

/** A tool's refusal, by its code. */
export class Fault extends Error {
  constructor(readonly code: string, message: string) {
    super(message)
  }
}

/** A tool called as whoever asked, answered with what it wrote. */
export type Call = (
  tool: string,
  args: Record<string, unknown>,
  /** the call's own eid, which one asked again keeps, so it runs once */
  id?: Eid,
) => Promise<Bundle[]>

/** Call tools through `runner` as `actor`; a refusal throws a {@link Fault}
 * saying why. */
export let caller =
  (runner: Runner, actor: Actor): Call => async (tool, args, id = mint()) => {
    await runner.ensure([tool])
    let landed = await runner.call({
      entity: { eid: id },
      call: { to: toolEid(tool), args },
      $actor: { ...actor },
    })
    let fault = faultOf(landed, id)
    if (fault) {
      throw new Fault(
        String((fault.refusal as Comp | undefined)?.code ?? tool),
        String((fault.content as Comp | undefined)?.body ?? tool),
      )
    }
    return answerOf(landed, id)
  }
