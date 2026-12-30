/**
 * The person's own pages on the dashboard, and what their forms do: their
 * profile, their agents, what others shared with them, a new space.
 *
 * @module
 */
import {
  ACCOUNT,
  accountOf,
  CHAT_LINKS,
  PASSKEYS,
  SHARED_APPS,
  SIGNED_IN,
  SIGNS_IN,
} from '@yaks/dashboard/account-rows'
import { sentence } from '@yaks/dashboard/page-parts'
import { SIDE_SPACES } from '@yaks/dashboard/side-rows'
import type { Said } from '@yaks/platform/cookie'
import type { Directory } from '@yaks/platform/directory-client'
import { url as hostUrl } from '@yaks/platform/host'
import { SLUG } from '@yaks/platform/names'
import {
  type AccountView,
  backTo,
  chatPath,
  logoPath,
  managePath,
} from '@yaks/platform/routes'
import { redirect } from '@yaks/serving/api-answers'
import { nothingHere } from '@yaks/site/status-pages'
import { CallError } from '@yaks/tools/errors'
import type { DeskPage } from './desk-pages.ts'
import { keptIn, refusal, saying, sideChosen, spend } from './manage-answers.ts'
import type { ManageEnv, ManageHost } from './manage-host.ts'
import { type ManageReads, type Owner, sideReads } from './manage-reads.ts'
import { shared } from './person-rows.ts'

// The lines of the page graph each page of the person's own is drawn from
// (@yaks/dashboard/account-rows, side-rows).
let DRAWN: Partial<Record<AccountView, string[]>> = {
  profile: [ACCOUNT, SIDE_SPACES, SIGNED_IN, CHAT_LINKS, PASSKEYS, SIGNS_IN],
  friends: [ACCOUNT],
  shared: [SHARED_APPS],
}

/** The person's own pages, and the link of a chat account of theirs. */
export type AccountPages<E> = {
  mine: (
    req: Request,
    env: E,
    dir: Directory,
    who: Owner,
    view: AccountView,
  ) => Promise<Response>
  linkFrom: (
    req: Request,
    env: E,
    dir: Directory,
    who: Owner,
    linking: string,
    space?: string | null,
  ) => Promise<Response>
}

/** The person's own pages, over what a host lends. */
export let accountPages = <E extends ManageEnv>(
  host: ManageHost<E>,
  { foresee, sideIn }: ManageReads<E>,
): AccountPages<E> => {
  // One page of the person's own (desk-pages.ts `desk`): their profile, their
  // agents, what others shared with them, a new space. The side's selector
  // holds the space this browser was last in, or the one `?space=` chose.
  let mine = async (
    req: Request,
    env: E,
    dir: Directory,
    who: Owner,
    view: AccountView,
    said?: Said,
    typed?: Pick<DeskPage, 'made'>,
  ): Promise<Response> => {
    let person = who.person
    let q = new URL(req.url).searchParams
    if (req.method == 'POST' && !said) {
      return account(req, env, dir, who, view)
    }
    if (req.method != 'GET' && req.method != 'HEAD' && req.method != 'POST') {
      return nothingHere(env)
    }
    if (req.method != 'POST') foresee(dir, person, view)
    let reads = sideReads(dir, who)
    let [
      deskPage,
      picks,
      name,
      own,
      panes,
      provider,
      drawn,
      side,
    ] = await Promise.all([
      host.desk(),
      reads[0],
      reads[1],
      dir.owned(person),
      reads[2],
      host.payments(env),
      // The rows a page drawn from the page graph's reads is drawn from
      // (@yaks/dashboard/account-rows), carried for its first paint, and the
      // agents Agents lists (agent-rows.ts).
      view == 'agents' ? host.agentsIn(env, dir, person) : DRAWN[view] &&
        Promise.all(
          DRAWN[view].map((l) => host.personRows(dir, person, l, env)),
        )
          .then((rows) => rows.flat()),
      sideIn(env, dir, person, reads[0], sideChosen(req)),
    ])
    // No space to hold in a side: a person who came for somebody's app.
    if (!side) {
      return view == 'profile'
        ? await spaceless(req, env, dir, who, { drawn, panes }, said)
        : redirect(hostUrl(env, managePath('profile')))
    }
    let space = side.slug
    // The Operator of the space the side holds wakes, as every page of a space
    // wakes it (`woken`), so its settings and chat, a press away, find it up.
    if (req.method == 'GET') host.woken(env, side.eid)
    let page = deskPage({
      person: who.person,
      space,
      view,
      apps: [],
      name: name ?? '',
      presenceHidden: drawn && accountOf(drawn)?.hidden,
      drawn,
      session: who.session,
      shops: provider.shops.on(),
      supportAvailable: side.support,
      side: {
        eid: side.eid,
        apps: side.apps,
        name,
        picture: await reads[4],
        admin: await reads[3],
      },
      spaces: !own || picks.some((s) => s.slug == own.slug) ? picks : [
        {
          slug: own.slug,
          title: own.title,
          owner: true,
          own: true,
          logo: logoPath(own),
        },
        ...picks,
      ],
      member: !side.owner,
      panes,
      ...typed,
      say: saying(req, said)?.say ?? '',
      no: saying(req, said)?.no,
    }, env)
    return spend(req, q.has('space') ? keptIn(page, space) : page)
  }

  // The account page of a person with no space (D-523): their profile and the
  // apps they use, with no side and no Operator. Nothing here makes a space.
  let spaceless = async (
    req: Request,
    env: E,
    dir: Directory,
    who: Owner,
    read: Pick<DeskPage, 'drawn' | 'panes'>,
    said?: Said,
  ) => {
    let person = who.person
    let [desk, customer, others] = await Promise.all([
      import('./desk-pages.ts'),
      dir.customers(person),
      shared(dir, person),
    ])
    // Every app they use: as somebody's customer, and those shared with them.
    let apps = new Map([
      ...customer.map(({ space, app }) =>
        [app.eid, {
          eid: app.eid,
          slug: app.slug,
          title: app.title,
          space: space.slug,
        }] as const
      ),
      ...others.map((a) => [a.eid, a] as const),
    ])
    let { say, no } = saying(req, said) ?? {}
    return spend(
      req,
      desk.customerPage(
        {
          person,
          session: who.session,
          ...read,
          say,
          no,
        },
        { apps: [...apps.values()] },
        env,
      ),
    )
  }

  // Linking the person's own account on a chat platform (`link`, one of
  // `ownLinks`' integrations), the sign-in held under their own space: from
  // Profile's Connect Discord, or a link the Operator sent them in a room
  // (operator-escalate.ts `verifying`), which opens straight onto the
  // platform's own confirm step and comes back to `space`'s chat.
  let linkFrom = async (
    req: Request,
    env: E,
    dir: Directory,
    who: Owner,
    linking: string,
    space?: string | null,
  ) => {
    if (
      !(await host.ownLinks(env, await dir.ownConnections(who.person))).some((
        l,
      ) => l.integration == linking)
    ) {
      return nothingHere(env)
    }
    return await host.linkOwn(
      req,
      env,
      who,
      await dir.own(who.person),
      linking,
      hostUrl(
        env,
        space && SLUG.test(space) ? chatPath(space) : managePath('profile'),
      ),
    )
  }

  let account = async (
    req: Request,
    env: E,
    dir: Directory,
    who: Owner,
    view: AccountView,
  ): Promise<Response> => {
    let form = await req.formData().catch(() => new FormData())
    if (view == 'space') {
      let made = {
        title: String(form.get('title') ?? '').trim().slice(0, 60),
        slug: String(form.get('slug') ?? '').trim().toLowerCase(),
        operator: String(form.get('operator') ?? '').trim(),
      }
      let { said } = await pressed(env, dir, who, 'space_new', {
        slug: made.slug,
        title: made.title || made.slug,
        ...made.operator ? { operator: made.operator } : {},
      })
      if (said) {
        return refusal(
          req,
          said,
          () => mine(req, env, dir, who, view, said, { made }),
        )
      }
      return keptIn(
        redirect(hostUrl(env, chatPath(made.slug)), 303),
        made.slug,
      )
    }
    // "Start building on yaks.app": the space a sign-up makes, and its
    // Operator. Made once, however often it is asked.
    if (view == 'profile' && form.has('start')) {
      let space = await host.settle(env, who.person)
      return keptIn(
        redirect(hostUrl(env, chatPath(space.slug)), 303),
        space.slug,
      )
    }
    if (view != 'profile' && view != 'friends') return nothingHere(env)
    // The side's fold (sidebar.ts `fold`), the aside's (frame.ts `toggle`)
    // and its width dragged (frame.ts `grip`), on any page: kept on the
    // person's row, then that page again, or for the script that sent it,
    // nothing more. A width of nothing gives the aside back the page's own.
    if (form.has('sidebar') || form.has('aside') || form.has('aside_width')) {
      let width = Math.round(Number(form.get('aside_width')))
      await dir.apply({
        entities: [{
          entity: { eid: who.person },
          ...form.has('sidebar')
            ? {
              desk_sidebar: { collapsed: form.get('sidebar') == 'collapsed' },
            }
            : form.has('aside')
            ? { desk_aside: { shut: form.get('aside') == 'shut' } }
            : { desk_aside: { width: width > 0 ? width : null } },
        }],
      }, { 'x-yak-person': who.person, 'x-yak-role': 'owner' })
      if (!req.headers.get('accept')?.includes('text/html')) {
        return new Response(null, { status: 204 })
      }
      return redirect(
        backTo(env, String(form.get('back') ?? ''), managePath('profile')),
        303,
      )
    }
    return nothingHere(env)
  }

  // A dashboard control is the tool the person's assistant would call, called
  // as the person pressing it, so the page and the assistant invite, remove and
  // choose a homepage one way. What the tool refuses is what the page says.
  let pressed = async (
    env: E,
    dir: Directory,
    who: Owner,
    name: string,
    args: Record<string, unknown>,
  ): Promise<{ said?: Said }> => {
    try {
      await host.tool({ env, dir, person: who.person }, name, args)
      return {}
    } catch (e) {
      if (e instanceof CallError) {
        return { said: { say: sentence(e.message), no: true } }
      }
      throw e
    }
  }

  return { mine, linkFrom }
}
