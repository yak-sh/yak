// The store's half of a connector's tool call (./store-roster.ts `callStored`):
// one declared tool run in the store that keeps the rows, recorded there as the
// caller's, just like an app command.
import { json, readBody, refuse, signed } from '@yaks/api'
import { FILED } from '@yaks/api/refuse'
import type { Bundle, Comp, NamedTool } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import type { Vouch } from '@yaks/member/app-authority'
import type { Runner } from '@yaks/tools'
import { answerOf, toolEid } from '@yaks/tools/result'
import { elapsed } from '@yaks/workerd/hops'
import type { StoreKind } from './store-words.ts'

/** What a host lends its store to run a call. */
export type CallHost = {
  kind: () => StoreKind
  /** the tools the store's packages declare, aimed at a space */
  tools: (space?: string) => Promise<NamedTool[]>
  /** what runs one of them */
  runner: (tools: NamedTool[]) => Pick<Runner, 'ensure' | 'call'>
  /** told the tool's name, for a stall's report; never its arguments */
  about: (name: string) => void
  /** takes the caller the request vouches as the one writing */
  vouch: (request: Request) => Vouch
  /** whether the store declares a component */
  speaks: (comp: string) => boolean
  /** rows as every door says them */
  speak: (rows: Bundle[]) => Bundle[] | Promise<Bundle[]>
}

type Asked = {
  name: string
  args: Comp
  id?: string
  source?: string
  space?: string
  withholds?: Comp
}

// A failed call's answer. The runner reported an exception as it was caught.
let failed = (failure: Bundle): Response => {
  let no = json({
    error: 'Refused',
    message: (failure.content as Comp)?.body,
  }, failure.exception ? 500 : 400)
  if (failure.exception) no.headers.set(FILED, '1')
  return no
}

/** The door over the store `host` holds. The host lets in only the kernel. */
export let toolDoor =
  (host: CallHost): (request: Request) => Promise<Response> =>
  async (request) => {
    try {
      let { name, args, id = crypto.randomUUID(), source, space, withholds } =
        JSON.parse(
          await elapsed('call_body_wait', () => readBody(request)),
        ) as Asked
      if (host.kind() == 'directory' && !space) {
        throw new Refused('a directory call needs space')
      }
      let tools = await host.tools(space)
      if (!tools.some((t) => t.name == name)) {
        throw new Refused(`no store tool ${name}`)
      }
      host.about(name)
      let run = host.runner(tools)
      await elapsed('call_register_wait', () => run.ensure([name]), name)
      let vouch = host.vouch(request)
      let call = signed([{
        entity: { eid: id },
        call: { to: toolEid(name), args, id, source },
        ...withholds && host.speaks('withholds') ? { withholds } : {},
      }], {
        ...(vouch.person ? { by: vouch.actor ?? vouch.person } : {}),
        ...(vouch.via ? { via: vouch.via } : {}),
      })[0]
      let answer = answerOf(
        await elapsed('call_run_wait', () => run.call(call), name),
        id,
      )
      let failure = answer.find((b) => b.refusal || b.exception)
      if (failure) return failed(failure)
      return json(
        await elapsed(
          'call_speak_wait',
          async () => await host.speak(answer),
          name,
        ),
      )
    } catch (e) {
      return refuse(e, request)
    }
  }
