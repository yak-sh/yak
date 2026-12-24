// The tools ./vocab.json declares. The acts come from the host's configuration
// and never from the graph, so no graph write widens what may be asked. What
// the steward reads of a request is its act and arguments (admin_request_list),
// since a task's title, body and comments are open to every writer.

import type { Bundle, Comp } from '@yaks/graph'
import { argsOf, who } from '@yaks/graph/call'
import { identityEid } from '@yaks/graph/identity'
import { signed } from '@yaks/graph/provenance'
import { token } from '@yaks/graph/sha256'
import type { Runs } from '@yaks/graph/tools'
import { operatorOf } from '@yaks/session'
import { CallError } from '@yaks/tools/errors'
import { said } from '@yaks/tools/result'
import { type Acts, ready, refusal, titled } from './acts.ts'

/** The acts, the project requests are filed to, and the project whose operator
 * is knocked for each one (`project` when absent). */
export type Options = { project: string; acts: Acts; notify?: string }

const REQUEST = 'admin_request'

let request = (b: Bundle) => b[REQUEST] as { act: string; args?: Comp }

let named = (b: Bundle): string => {
  let { prefix, num, eid } = b.entity as Comp & { eid: string }
  return prefix && num ? `${prefix}-${num}` : `#${eid}`
}

/** The implementations, over the host's configured acts. */
export let runs = (_host: unknown, options: Options): Runs => {
  let acts = ready(options.acts)
  let admit = (act: string, args: unknown) => {
    let why = refusal(acts, act, args)
    if (why) throw new CallError('rules', why)
  }
  return {
    admin_act_list: (call) => [said(call, JSON.stringify(acts, null, 2))],

    admin_request_new: async (call, graph) => {
      let { act: name, args: given } = argsOf(call)
      let act = String(name)
      let args = (given ?? {}) as Comp
      admit(act, args)
      let eid = identityEid(REQUEST, [call.entity.eid])
      let title = titled(act, args)
      let target = options.notify ?? options.project
      await graph.apply(
        signed([{
          entity: { eid },
          task: {},
          [REQUEST]: { act, args },
          doc: { title },
          filed: { project: options.project },
        }, {
          entity: { eid: identityEid('admin_request_knock', [eid]) },
          knock: {
            target: await operatorOf(graph, target) ?? target,
            about: eid,
          },
          doc: {
            body: `An admin request waits for the steward: ${title}. ` +
              'The steward reads it with admin_request_list.',
          },
        }], who(call)),
        { trusted: true },
      )
      let [row] = await graph.get([eid])
      return [said(call, `Filed ${named(row)} for the steward: ${title}`)]
    },

    admin_request_list: async (call, graph) => {
      let rows = await graph.read(
        `.${REQUEST}&!completed&!cancelled&?decided&?created`,
      )
      return [said(
        call,
        rows.map((b) => {
          let { act, args = {} } = request(b)
          let why = refusal(acts, act, args)
          return JSON.stringify({
            request: named(b),
            act,
            args,
            asker: (b.created as Comp | undefined)?.by,
            session: (b.created as Comp | undefined)?.via,
            answer: (b.decided as Comp | undefined)?.verdict ?? 'none',
            ...why ? { outside: why } : {},
          })
        }).join('\n') || 'No open admin requests.',
      )]
    },

    admin_request_answer: async (call, graph) => {
      let { request: id, verdict, reason } = argsOf(call)
      let eid = String(id)
      let [row] = await graph.get([eid])
      if (!row?.[REQUEST]) {
        throw new CallError('request', `${eid} is not an admin request`)
      }
      if (row.decided || row.cancelled || row.completed) {
        throw new CallError('request', `${named(row)} is already answered`)
      }
      let { act, args = {} } = request(row)
      let yes = verdict == 'approved'
      if (yes) admit(act, args)
      return [{
        entity: { eid },
        $was: { decided: { verdict: token(null) } },
        decided: { verdict: String(verdict) },
        ...yes ? {} : { cancelled: { reason: String(reason) } },
      }, {
        entity: { eid: '$reason' },
        comment: { target: eid },
        doc: { body: `${yes ? 'Approved' : 'Declined'}: ${reason}` },
      }]
    },
  }
}
