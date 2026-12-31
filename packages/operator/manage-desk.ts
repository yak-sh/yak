/**
 * One page of a space's on the dashboard, read whole and drawn.
 *
 * @module
 */
import { DAYS } from '@yaks/cloudflare/view-queries'
import { askOf } from '@yaks/connections/connections-page'
import { browserLanguages } from '@yaks/copy'
import { listedRows } from '@yaks/dashboard/space-apps'
import type { SpacePage } from '@yaks/dashboard/space-pages-view'
import { reachableSpaces } from '@yaks/friends/friend-reads'
import { mint } from '@yaks/graph'
import { peopleLines } from '@yaks/member/people-view'
import { telling } from '@yaks/platform/cookie'
import type { Directory } from '@yaks/platform/directory-client'
import type { Space } from '@yaks/platform/directory-types'
import { apex } from '@yaks/platform/host'
import { paid } from '@yaks/platform/plans'
import { walkTo } from '@yaks/platform/platform-helpers'
import { logoPath, MANAGE } from '@yaks/platform/routes'
import { contactCard } from '@yaks/selling/support-contract-view'
import { redirect } from '@yaks/serving/api-answers'
import { shelf } from '@yaks/serving/app-serving'
import { reached } from '@yaks/workerd/hops'
import { keptIn, saying, sentFrom, spend } from './manage-answers.ts'
import type {
  DeskView,
  ManageEnv,
  ManageHost,
  SpaceDesk,
} from './manage-host.ts'
import { type Owner, sideReads } from './manage-reads.ts'
import { sideApps } from './person-rows.ts'

// What a read has answered by now, or nothing while it is still out: a page
// that shows it only when it is in hand never waits on it.
let inHand = <T>(read?: Promise<T>) => Promise.race([read, undefined])

/** Draws one page of a space's, over what a host lends. */
export let spaceDesk = <E extends ManageEnv>(
  host: ManageHost<E>,
): SpaceDesk<E> => {
  // One page of a space's (desk-pages.ts `desk`), for its owner, or its Operator for
  // a member who may change it.
  let desk: SpaceDesk<E> = async (
    req: Request,
    env: E,
    dir: Directory,
    space: Space,
    who: Owner,
    view: DeskView,
    options = {},
  ): Promise<Response> => {
    let { said, ...shown } = options
    reached('desk', null)
    let owner = who.person
    let q = new URL(req.url).searchParams
    // Back from the payment provider's checkout (billing.ts): the page again
    // without the provider's word in its address, saying it went through when
    // it did. The webhook is what moves the tier and it may not have landed
    // yet, so the line says "in a moment" rather than claiming something this
    // request cannot see.
    if (q.has('paid') && req.method == 'GET') {
      let to = sentFrom(req, env)
      to.searchParams.delete('paid')
      let res = redirect(to.href, 303)
      return q.get('paid') == '1'
        ? telling(res, {
          say:
            'Thanks — that went through. Your space moves to its new plan in a moment.',
        }, MANAGE)
        : res
    }
    // Everything a page shows, asked at once: nothing here waits on anything but
    // the apps it says something about.
    // Connections names no app in the trash, so it reads the live ones, by the
    // walk its rows ask them by, and how many there are in all: a trash only
    // grows, and read whole on each view it held the directory past a second
    // (bug 73244693).
    let shelved = (async () => {
      if (view != 'connections') {
        let shelves = shelf(await dir.apps(space), who)
        return {
          ...shelves,
          gone: shelves.here.filter((a) => a.trashed).length,
        }
      }
      let walk = walkTo(space.slug, space.eid)
      let [apps, held] = await Promise.all([dir.live(walk), dir.appCount(walk)])
      let ours = apps.filter((app) => app.space == space.eid)
      return { ...shelf(ours, who), gone: Math.max(0, held - apps.length) }
    })()
    // The agents the person connected, for the pages that say how to make an
    // app with one: Apps and New app. They are drawn with them only if their
    // row is in hand once everything else is, since a person whose grants are
    // not yet in the directory has them read from the provider's KV, which
    // takes longer than the rest of the page (T-149703, grant-rows.ts); the
    // page graph asks for the row when it is not (agent-rows.ts), and what
    // depends on it waits unsettled (@yaks/dashboard/page-parts `state`).
    let agentsRow = view == 'apps' || view == 'new'
      ? host.agentsIn(env, dir, owner)
      : undefined
    let [
      deskPage,
      { all, mine, gone },
      drawn,
      [picks, name, panes, platformAdmin, picture],
      operator,
      provider,
      lines,
      hosts,
      held,
      renewals,
      support,
      machines,
      reach,
    ] = await Promise.all([
      host.desk(),
      shelved,
      // Carry the list for first paint. The page graph reads repair status
      // separately so a stalled Operator cannot hold the app list.
      view == 'apps'
        ? host.listedApps(dir, space, who).then((apps) =>
          listedRows(owner, space.eid, apps)
        )
        : view == 'visits'
        ? host.visitsRows(env, dir, owner, space.eid, q.has('bots')).then((
          r,
        ) => [
          ...r.apps,
          ...r.counts,
        ])
        : view == 'people'
        ? Promise.all(
          Object.values(
            peopleLines({
              person: owner,
              space: { eid: space.eid, slug: space.slug },
            }),
          ).map((l) =>
            host.personRows(dir, owner, l, env, {
              inviteApp: shown.peopleInvite?.app,
            })
          ),
        ).then((all) => all.flat())
        : view == 'selling' || view == 'billing'
        ? host.paymentDrawn(env, dir, space, owner, view)
        : view == 'connections'
        // The approvals waiting on a connection come once the page is open.
        ? host.connectionsRow(env, dir, who, space, askOf(q), {
          asking: false,
        }).then((
          row,
        ) => [row])
        : view == 'new'
        ? []
        : undefined,
      Promise.all(sideReads(dir, who)),
      view == 'operator'
        ? host.pages().then((part) =>
          part.operatorBody(
            env,
            space,
            who,
            dir,
            req.method == 'POST' || q.get('settings') == 'full',
            browserLanguages(req.headers.get('accept-language') ?? ''),
          )
        )
        : undefined,
      host.payments(env),
      dir.lines(walkTo(space.slug, space.eid)),
      dir.hosts(walkTo(space.slug, space.eid)),
      // The rows a page drawn from the page graph's reads is drawn from
      // (@yaks/dashboard/space-pages-view), carried for its first paint.
      view == 'settings' || view == 'domains' || view == 'trash'
        ? host.spaceHeld(env, dir, owner, space.eid, view, q.get('q') ?? '')
        : undefined,
      // As the page asked them ahead (`rowsAhead`), by its walk.
      view == 'billing'
        ? host.billedDomains(env, dir, space, walkTo(space.slug, space.eid))
        : undefined,
      view == 'billing' || view == 'operator' && who.role != 'owner'
        ? host.supportFor(env, walkTo(space.slug, space.eid), dir)
        : null,
      view == 'settings' && who.role == 'owner'
        ? host.machines(env, space.eid)
        : [],
      // The spaces a domain can be offered to, picked rather than typed.
      view == 'domains' ? reachableSpaces(dir, owner) : undefined,
    ])
    let connected = await inHand(agentsRow)
    reached('desk_read', null)
    let message = saying(req, said)
    let undoTrash = view == 'apps' && message?.undoTrash?.space == space.eid
      ? { app: message.undoTrash.app, say: message.say }
      : undefined
    let page = deskPage({
      person: who.person,
      ...shown,
      // Apps' and New app's rows carry the agents connected, where in hand; a
      // space's Settings, Domains and Trash carry each of their lines'.
      drawn: drawn ? [...drawn, ...connected ?? []] : held &&
        Object.values(held).flatMap((rows) => Array.isArray(rows) ? rows : []),
      viewDays: DAYS,
      space: space.slug,
      spaceEid: space.eid,
      view,
      apps: all.map((a) => ({
        eid: a.eid,
        slug: a.slug,
        title: a.title,
        source: a.source,
        generatedIcon: a.generatedIcon,
        home: a.home,
        access: a.access,
        gallery: host.gallery(a),
      })),
      sift: { q: q.get('q') ?? '', sort: q.get('sort') ?? '' },
      bots: q.has('bots'),
      binned: gone +
        hosts.filter((h) => h.trashed).length +
        lines.filter((l) => l.trashed).length,
      shops: provider.shops.on(),
      side: { apps: sideApps(mine), name, picture, admin: platformAdmin },
      paying: paid(space.tier),
      ...held && {
        spaceView: {
          person: owner,
          space: space.eid,
          page: view as SpacePage,
          machines: machines.map(({ id, name, browser }) => ({
            id,
            name,
            browser: !!browser,
          })),
          apex: apex(env),
          ...reach ? { spaces: reach.filter((s) => s.eid != space.eid) } : {},
          checkout: provider.plans.on(),
          renewed: q.get('renewed') ?? undefined,
          ordered: q.get('domain') ?? undefined,
        },
        held,
      },
      supportAvailable: !!support,
      support: view == 'billing' && support
        ? contactCard(space.slug, support, {
          id: mint(),
          sent: q.get('support') == 'sent',
          log: support.contract.provider == who.person,
        })
        : undefined,
      renewals,
      spaces: picks.some((s) => s.slug == space.slug) ? picks : [
        {
          slug: space.slug,
          title: space.title,
          owner: who.role == 'owner',
          own: false,
          operator: space.operator,
          logo: logoPath(space),
        },
        ...picks,
      ],
      operator,
      member: who.role != 'owner',
      panes,
      say: undoTrash ? '' : message?.say,
      no: message?.no,
      undoTrash,
    }, env)
    return spend(req, keptIn(page, space.slug))
  }

  return desk
}
