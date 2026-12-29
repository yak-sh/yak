// What an agent may ask for here: the `@yaks/phone/tools` entry point, the
// implementation behind `text_send` in ./vocab.json. It writes a text that
// asks to be sent (`deliver{to}`), and ./effects.ts hands it to the texter
// the config's `sender.via` names, so this file never talks to a provider.
// Before it goes, the writer reads what the person was sent (@yaks/mail/sent).
// A host that lends a caller's reach gets ./number-tools.ts too.

import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { argsOf, referenced } from '@yaks/graph/call'
import { loadTools, type Runs } from '@yaks/graph/tools'
import { CallError } from '@yaks/tools/errors'
import { line } from '@yaks/query'
import { human } from '@yaks/id'
import type { Host } from '@yaks/host'
import { correspondence } from '@yaks/mail/sent-local'
import { review, seen } from '@yaks/mail/sent'
import { said } from '@yaks/tools/result'
import { consented } from './text.ts'
import { mobile } from './mobile.ts'
import type { runs as numbers } from './number-tools.ts'
import { named } from './vocab.ts'

let str = (v: unknown): string => v == null ? '' : String(v)

// Who `to` names: a number someone here wears, or an id or name.
let reached = async (graph: Graph, to: string): Promise<Eid | undefined> => {
  let number = /[a-z]/i.test(to) ? null : mobile(to)
  if (number) {
    let [found] = await graph.read(
      line`.phone.number=${number}&.fields=phone.number`,
    )
    return found?.entity.eid
  }
  let [eid] = await referenced(graph, [to], 'phone')
  return (await graph.get([eid], ['phone']))[0]?.entity.eid
}

/** What a host lends the tools for a space's own numbers. */
export type Lent = Parameters<typeof numbers>[1]

// Their code is imported by the first call of one, so a host that lends no
// reach never loads it.
let numbering = (lent: Lent): Runs =>
  Object.fromEntries(
    loadTools(
      named,
      async () => (await import('./number-tools.ts')).runs(null, lent),
    ).map((t) => [t.name, t.run]),
  )

/** The implementations of the tools ./vocab.ts declares: `text_send`, and with
 * a caller's `reach`, the number tools. */
export let runs = (
  host?: Pick<Host, 'correspondence'> | null,
  options: Partial<Lent> = {},
): Runs => ({
  ...options.reach ? numbering({ reach: options.reach }) : {},
  text_send: async (call, graph): Promise<Bundle[]> => {
    let args = argsOf(call)
    let to = str(args.to).trim()
    let body = str(args.body).trim()
    if (!body) throw new CallError('body', 'a text needs words — say --body')
    let person = to ? await reached(graph, to) : undefined
    let [row] = person ? await graph.get([person], ['phone']) : []
    let consent = person ? await consented(graph, person) : undefined
    if (!(row?.phone as Comp | undefined)?.number) {
      throw new CallError('to', `nobody here has a phone number at ${to}`)
    }
    if (!consent?.sms_consent) {
      throw new CallError(
        'to',
        `${to} has not agreed to texts: only someone with an sms_consent is texted`,
      )
    }
    let history = await correspondence(graph, [person!], host)
    if (!seen(history, args.seen)) {
      return [
        said(call, review(history, `to ${to}\n\n${body}`, human(graph.vocab))),
      ]
    }
    return [{
      entity: { eid: '$text' },
      doc: { body },
      text: {},
      deliver: { to: person },
    }]
  },
})
