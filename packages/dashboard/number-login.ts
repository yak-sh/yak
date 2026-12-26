// The page that shows an owner their softphone sign-in for a number.
import { Unsent } from '@yaks/host/senders'
import { Button, Form } from '@yaks/ui/parts'
import { createElement as h, type ReactNode } from 'react'
import { type PhoneLine, shown } from '@yaks/phone'
import type { Keeping } from '@yaks/phone/number-host'
import { revealVoice } from '@yaks/phone/number-voice'

/** What a host lends the page. */
export type LoginHost = {
  /** the space's numbers */
  lines: () => Promise<(PhoneLine & { trashed?: unknown })[]>
  keeping: () => Keeping
  page: (
    at: {
      title: string
      lead: string
      status?: number
      headers: Record<string, string>
    },
    part: ReactNode,
  ) => Response
  nothingHere: () => Response
}

/** The browser owner can reveal only their own softphone sign-in. */
export let numberLogin = async (
  host: LoginHost,
  req: Request,
  person: string,
  eid: string,
): Promise<Response> => {
  let line = (await host.lines()).find((l) =>
    l.eid == eid && l.voice && !l.ordering && !l.trashed
  )
  if (!line) return host.nothingHere()
  let title = `Softphone sign-in for ${shown(line.number)}`
  let headers = {
    'cache-control': 'private, no-store',
    'referrer-policy': 'no-referrer',
    'x-robots-tag': 'noindex',
  }
  if (req.method == 'HEAD') return new Response(null, { headers })
  if (req.method == 'GET') {
    return host.page(
      { title, lead: 'Use your sign-in in a SIP softphone.', headers },
      h(
        Form,
        { method: 'post' },
        h(Button, { type: 'submit' }, 'Show my sign-in'),
      ),
    )
  }
  if (req.method != 'POST') return host.nothingHere()
  let pending = Symbol('pending sign-in')
  let login = await revealVoice(host.keeping(), line, person).catch((error) => {
    if (error instanceof Unsent) return pending
    throw error
  })
  if (typeof login == 'symbol') {
    return host.page(
      {
        title,
        lead:
          'The phone company is still setting up your sign-in. Try again in a minute.',
        status: 202,
        headers,
      },
      h(
        Form,
        { method: 'post' },
        h(Button, { type: 'submit' }, 'Try again'),
      ),
    )
  }
  if (!login) return host.nothingHere()
  return host.page(
    { title, lead: 'Enter these details in your SIP softphone.', headers },
    h(
      'dl',
      null,
      ...Object.entries({
        Server: login.server,
        Username: login.user,
        Password: login.password,
      }).flatMap((
        [label, value],
      ) => [h('dt', null, label), h('dd', null, h('code', null, value))]),
    ),
  )
}
