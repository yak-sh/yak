import { submission } from '@yaks/api/body'
import { Form } from '@yaks/ui/Form'
import { Stack } from '@yaks/ui/Stack'
import { createElement as h, type ReactNode } from 'react'
import { agentApproval, agentToken, type Approval } from './agent-token.ts'
import { copyable, held, send } from '@yaks/platform/page-parts'
import type { Tools } from '@yaks/tools/declared'
import { customerCommands } from './app-agent.ts'
import { appReads } from '@yaks/platform/app-authority'
import type { App, Role, Space } from '@yaks/platform/directory-types'
import { apex, type Host } from '@yaks/platform/host'
import { hostOf, signInReturn } from '@yaks/platform/routes'
import { opened, seal } from '@yaks/platform/seal'
import { type Claims } from '@yaks/identity/token'

type Consent = Omit<Approval, 'until'> & { write: boolean; exp: number }

type Page = (at: {
  title: string
  lead: string
  headers: Record<string, string>
  status?: number
}, ...parts: ReactNode[]) => Response

let headers = {
  'cache-control': 'private, no-store',
  'referrer-policy': 'no-referrer',
  'content-security-policy': "frame-ancestors 'none'; form-action 'self'",
}

type Door = {
  session: () => Promise<(Claims & { via: string }) | null>
  appAt: (eid: string) => Promise<{ space: Space; app: App } | null>
  standing: (
    space: Space,
    app: App,
    person: string,
  ) => Promise<{ role: Role | null }>
  friend: (space: string, person: string) => boolean | Promise<boolean>
  tools: (space: Space, app: App) => Promise<Tools>
  address: (space: Space, app: App) => string
  lost: () => Response
  page: Page
  copying: () => ReactNode
}

/** Each button authorizes one scope on one app for the browser that saw it.
 * Only the person gets the token. No callback or redirect receives it. */
export let agentConsent = async (
  req: Request,
  env: Host & { SESSION_SECRET?: string },
  door: Door,
  now: number = Date.now(),
): Promise<Response> => {
  if (hostOf(req, env) != apex(env)) return door.lost()
  if (req.method != 'GET' && req.method != 'POST') {
    return new Response(null, { status: 405, headers: { allow: 'GET, POST' } })
  }
  let who = await door.session()
  let secret = env.SESSION_SECRET
  if (!who || !secret || who.render) return signInReturn(req, env)
  let eid = new URL(req.url).searchParams.get('app')
  let at = eid && await door.appAt(eid)
  if (
    !at || at.space.trashed || at.app.trashed ||
    (who.space && who.space != at.space.eid)
  ) return door.lost()
  let { person, via, session } = who
  let { space, app: target } = at
  let { access, eid: app } = target
  let reads = appReads(access, { role: null }) ||
    appReads(access, await door.standing(space, target, person)) ||
    access == 'friends' && await door.friend(space.eid, person)
  if (
    !reads &&
    (access != 'private' ||
      !customerCommands(await door.tools(space, target), person))
  ) return door.lost()
  let { page, copying } = door
  let address = door.address(space, target)
  let action = agentApproval(app)
  if (req.method == 'GET') {
    let choice = async (label: string, write: boolean) => {
      let proof = await seal(
        'agent-consent',
        {
          app,
          person,
          via,
          session,
          write,
          exp: Math.floor(now / 1000) + 600,
        } satisfies Consent,
        secret,
      )
      return h(
        Form,
        { method: 'post', action },
        held('consent', proof),
        h('div', null, send(label)),
      )
    }
    return page(
      {
        title: 'Give an agent access?',
        lead:
          'Choose what your agent can do for up to one hour in this app only.',
        headers,
      },
      h('p', null, address),
      h(
        'p',
        null,
        reads
          ? 'The agent can read the data you can see. Write access also lets the agent change data and run the commands this app offers you.'
          : 'Your agent can run the commands offered to customers. The token follows your app permissions, including any changes in the next hour.',
      ),
      h(
        Stack,
        null,
        reads && await choice('Allow reading only', false),
        await choice('Allow changes and commands', true),
        h('a', { href: address }, 'Cancel'),
      ),
    )
  }
  let form = await submission(req, 4096)
  let proof = 'fields' in form
    ? await opened<Consent>(
      'agent-consent',
      form.fields.get('consent') ?? '',
      secret,
    )
    : null
  if (
    !proof || proof.exp * 1000 <= now || proof.app != app ||
    proof.person != person || proof.session != session || proof.via != via
  ) {
    return page({
      title: 'Request expired',
      lead: 'Review the app and choose access again.',
      status: 403,
      headers,
    }, h('a', { href: action }, 'Review access'))
  }
  let token = await agentToken(
    secret,
    { app, person, via, session, until: who.exp },
    proof.write,
    now,
  )
  return page(
    {
      title: proof.write ? 'Read and write token' : 'Read-only token',
      lead:
        'Copy this private token to your agent. Anyone with the token has the approved access for up to one hour or until you sign out.',
      headers,
    },
    h('p', null, address),
    copyable(token, 'agent token'),
    copying(),
  )
}
