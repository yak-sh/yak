// The HTTP approval link: retain its wire format, sign-in handling and page,
// while the host authenticates the visitor and reaches the space's store.
import { createElement as h } from 'react'
import { Markdown } from '@yaks/markdown'
import { Button, Card, Form, Logo } from '@yaks/ui/parts'
import { apex, type Host } from '@yaks/platform/host'
import { APPROVE } from '@yaks/platform/routes'
import { opened, seal } from '@yaks/platform/seal'
import { held } from '@yaks/dashboard/page-parts'
import { home, type Kids, type Said } from '@yaks/dashboard/page-presentation'
import {
  NO_SEAT,
  type Press,
  type Standing,
} from './operator-approval-answer.ts'
import { WAS, type Was } from './operator-approval-card.ts'
import type { Space } from '@yaks/platform/directory-types'

/** The space, approval and digest, as used in existing links. */
type Pass = [space: string, approval: string, digest: string]

export let approvalLink = async (
  env: Host,
  secret: string,
  space: string,
  approval: string,
  digest: string,
): Promise<string> => {
  let t = await seal(
    'approval',
    [space, approval, digest] satisfies Pass,
    secret,
  )
  return `https://${apex(env)}${APPROVE}?t=${t}`
}

export type ApprovalDoor = {
  secret: () => string
  person: (request: Request) => Promise<string | null>
  answer: (
    space: string,
    press: { approval: string; digest: string } & Press,
  ) => Promise<Standing>
  space: (eid: string) => Promise<Space | null>
  page: (at: Said, ...parts: Kids[]) => Response
}

// Whose a link is, as its page names them: the space and what its Operator
// is called, where the page can say so.
type Whose = { operator: string; space: string }

let PAGE = {
  waiting: (say: string, { operator, space }: Whose) => ({
    title: `${say}?`,
    lead:
      `${operator}, the Operator of ${space}, will do this once you approve it. Nothing happens until you do.`,
  }),
  done: (say: string) => ({ title: 'Done', lead: `${say}: done.` }),
  declined: (say: string, { operator }: Whose) => ({
    title: 'Declined',
    lead: `${say}: not done. ${operator} knows you declined it.`,
  }),
  used: (say: string, _: Whose, said?: string, was: Was = 'answering') => ({
    title: was == 'settled' ? 'No longer waiting' : 'Already answered',
    lead: `${say}? ${said ?? WAS[was]}`,
  }),
  gone: (_: string, { operator }: Whose) => ({
    title: 'Approval request unavailable',
    lead: `What it was for changed or is gone. Ask ${operator} again.`,
  }),
  failed: (say: string, { operator }: Whose, why?: string) => ({
    title: 'Approved action failed',
    lead: `${say}: it did not go through.${
      why ? ` ${why.replace(/\s*$/, '').replace(/([^.!?])$/, '$1.')}` : ''
    } ${operator} knows why.`,
  }),
  theirs: () => ({
    title: 'Approval link belongs to another person',
    lead: 'Sign in as the person it was given to, then open it again.',
  }),
  forbidden: () => ({ title: 'You can’t answer this approval', lead: NO_SEAT }),
}

// Where a link's person goes back to: their conversation with its Operator.
let back = (env: Host, slug: string, { operator }: Whose) =>
  h(
    'a',
    { className: 'Away', href: `https://${apex(env)}/manage/${slug}` },
    `Back to ${operator}`,
  )

/**
 * `GET` and `POST` {@link APPROVE}: the page a link opens, and its press,
 * Approve or Decline, asked of the space's Operator (`/operator/approval`,
 * build.ts) with who is signed in. A link only its person opens sends a
 * browser signed in as nobody to sign in first. Its page names the space and
 * its Operator and leads back to their conversation, except to someone else.
 */
export let approvalDoor = async (
  req: Request,
  env: Host,
  host: ApprovalDoor,
): Promise<Response> => {
  let press = req.method == 'POST'
  let form = press ? await req.formData() : undefined
  let t = form
    ? String(form.get('t') ?? '')
    : new URL(req.url).searchParams.get('t') ?? ''
  // A Builder still on the code before Decline reads only `press`, so a
  // decline is sent as no press: there it shows the link again, never runs.
  let decline = form?.get('act') == 'decline'
  let pass = await opened<Pass>('approval', t, host.secret())
  let who = await host.person(req)
  let standing: Standing = { state: 'gone' }
  let space: Space | null = null
  if (Array.isArray(pass)) {
    let [eid, approval, digest] = pass
    let [status, at] = await Promise.all([
      host.answer(eid, {
        approval,
        digest,
        press: press && !decline,
        decline,
        who,
      }),
      host.space(eid),
    ])
    standing = status
    space = at
  }
  if (standing.state == 'theirs' && !who && !press) {
    return new Response(null, {
      status: 303,
      headers: {
        location: `/login?return=${encodeURIComponent(`${APPROVE}?t=${t}`)}`,
      },
    })
  }
  // Only the link's person, or anyone holding a texted one, reads whose it is.
  let shown = space && standing.state != 'theirs'
  let whose: Whose = shown
    ? { operator: space!.operator, space: space!.title || space!.slug }
    : { operator: 'your Operator', space: 'your space' }
  let { title, lead } = PAGE[standing.state](
    standing.say ?? '',
    whose,
    standing.said,
    standing.was,
  )
  return host.page(
    {
      title,
      lead: standing.logo === undefined
        ? lead
        : h(Logo, { src: standing.logo ?? undefined }, lead),
      status: standing.state == 'gone' ? 404 : 200,
      headers: {
        'cache-control': 'private, no-store',
        'referrer-policy': 'no-referrer',
      },
    },
    standing.state == 'waiting' && standing.terms
      ? h(Card, null, h(Markdown, { source: standing.terms }))
      : null,
    standing.state == 'waiting'
      ? h(
        Form,
        { method: 'post', action: APPROVE },
        held('t', t),
        h(
          Button,
          { mod: 'go', type: 'submit', name: 'act', value: 'approve' },
          'Approve',
        ),
        h(Button, { type: 'submit', name: 'act', value: 'decline' }, 'Decline'),
      )
      : null,
    shown ? back(env, space!.slug, whose) : home(env),
  )
}
