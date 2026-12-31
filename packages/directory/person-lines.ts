/**
 * The lines the directory answers as reads of the signed-in person, live on
 * its `/person/ws` (graph.ts): the sidebar's (./side-rows.ts), their account
 * and friends (@yaks/dashboard/account-rows), the Updates waiting on them
 * (./update-waiting.ts), what it holds for them in a space
 * (./update-rows.ts `updateOffers`), how they are told things away from the
 * page (@yaks/operator/operator-settings), the apps a space's Apps page lists
 * (./space-apps.ts), who is in a space they own (./people-rows.ts), a
 * space's payments (@yaks/selling/payment-rows), of a space they own, its
 * Settings, Domains and Trash pages' (./space-pages.ts), where an app's
 * drafts stand (@yaks/operator/app-canvas `appDrafted`), the grants they hold
 * (@yaks/dashboard/agents `GRANTS`), when a space's Connections page moved
 * (./connections-page.ts `connectionsMoved`), a space's Dashboard's
 * agents' work and suggestions (./dashboard.ts), and what an owner must set
 * up in a space before something works (./blockers.ts).
 *
 * @module
 */
import { type Bundle, dead, type ReadOpts, type ReadTx } from '@yaks/graph'
import { after } from '@yaks/fp'
import { appsSpace, sideLine } from '@yaks/dashboard/side-rows'
import {
  ACCOUNT,
  accountLine,
  CHAT_LINKS,
  FRIENDS,
} from '@yaks/dashboard/account-rows'
import { UPDATE_WAITING } from '@yaks/dashboard/update-waiting'
import { offersSpace } from '@yaks/dashboard/offer-rows'
import { reachedLine } from '@yaks/platform/names'
import { listedSpace } from '@yaks/dashboard/space-apps'
import { peopleLine } from '@yaks/member/people-rows'
import { paymentLine, paymentPart } from '@yaks/selling/payment-rows'
import { spaceLine } from '@yaks/dashboard/space-pages'
import { draftedApp } from '@yaks/platform/names'
import { GRANTS } from '@yaks/dashboard/agents'
import { movedSpace } from '@yaks/connections/connections-page'
import { confirmedFriends } from './friend-relationship.ts'
import { suggestedSpace, workSpace } from '@yaks/dashboard/dashboard'
import { blockersSpace } from '@yaks/connections/blockers'

/** A directory socket following the lifetime of a signed-in page. */
export let PAGE_PRESENCE = 'x-yak-page-presence'

/** Whether the directory answers `line` as a read of the person. */
export let personLine = (line: string): boolean =>
  line == UPDATE_WAITING || sideLine(line) || accountLine(line) ||
  offersSpace(line) != undefined || reachedLine(line) ||
  listedSpace(line) != undefined || peopleLine(line) || paymentLine(line) ||
  !!spaceLine(line) || draftedApp(line) != undefined || line == GRANTS ||
  movedSpace(line) != undefined || workSpace(line) != undefined ||
  suggestedSpace(line) != undefined || blockersSpace(line) != undefined

/** The space whose release files or version a personal watch draws. */
export let releaseSpace = (line: string): string | undefined =>
  appsSpace(line) ?? listedSpace(line) ?? offersSpace(line) ??
    spaceLine(line)?.space ?? movedSpace(line) ?? workSpace(line) ??
    suggestedSpace(line) ?? blockersSpace(line)

type Watch = (line: string, read?: ReadOpts) => boolean

/** The Friends watches of confirmed friends of these people. A
 * partial patch without a person refreshes Friends watches conservatively. */
export let presenceWatches = (
  read: ReadTx['read'],
  people: (string | null)[],
): Watch | Promise<Watch> => {
  if (!people.length) return () => false
  let known = people.filter((id) => id != null)
  if (known.length != people.length) return (line) => line == FRIENDS
  return after(
    confirmedFriends(read, known),
    (friends) => (line, who) =>
      line == FRIENDS && !!who?.person && friends.has(who.person),
  )
}

// A deletion that says nothing of what it took, which any line could have
// drawn: a commit's own deletions arrive as they stood (@yaks/api/reached
// `computed`), and only a cascade's arrive bare. One that says is judged by
// the components it took, as a write is by those it wrote, so a spent job's
// wake row moves no line.
let blind = (b: Bundle) =>
  '$delete' in b &&
  Object.keys(b).every((key) => key == 'entity' || key.startsWith('$'))

// Whether `b` moves where the app `app`'s drafts stand
// (@yaks/operator/app-canvas `appDrafted`): its row, one of its drafts, a
// write into one, or a row gone that could have been one of those.
let draftMoved = (b: Bundle, app: string) => {
  let draft = b.app_draft as {
    app?: string
    previewed?: string
    message?: string
  } | undefined
  return blind(b) || b.entity.eid == app ||
    (b.written as { app?: string } | undefined)?.app == app ||
    (draft?.app
      ? draft.app == app
      : !!draft?.previewed || draft?.message !== undefined)
}

let DIRECTORY_VIEWS = [
  'member',
  'space',
  'trashed',
  'app_transfer',
  'app_transfer_answer',
  'app_proposal',
  'app_proposal_published',
  'app_proposal_returned',
  'app_proposal_prepared',
  'app_proposal_referred',
  'app_role_review',
  'domain_transfer',
  'domain_transfer_answer',
  'relationship',
  'edge',
  'decided',
  'proposed',
  // What the side draws (./side.ts): names, logos and icons.
  'doc',
  'operator',
  'space_logo',
  'app_icon',
  'email',
  'profile_picture',
  // An address taken off their account, and put back.
  'signin_removed',
  // The person's account, browsers and friends (account-rows).
  'presence',
  'grant',
  // A browser signed in, and signed out: a write names only what
  // changed, so its end is `cancelled` alone.
  'browser_session',
  'cancelled',
  // A suggestion dismissed on a space's Dashboard (./dashboard.ts).
  'dismissed_suggestions',
  // An agent connected or disconnected (agents).
  'oauth_grant',
  // A friend's message, and its reading (update-rows).
  'knock',
  'opened',
  // How they are told things away from the page, and the number
  // they agreed to texts at (operator-settings).
  'operator_alerts',
  'push_subscription',
  'push_device',
  'push_loss',
  'sms_consent',
  // Who is in a space they own: an invitation, and another
  // space's Operator let in and taken back out (people-rows).
  'invite',
  'invite_link',
  'invite_used',
  'operator_reach',
  'tombstone',
  // A space's plan, seller, credit and month (payment-rows).
  'plan',
  'seller',
  'comped',
  'plan_trial',
  'comp',
  'fee',
  'budget',
  'starter',
  // What a space must set up, the asker's directions, and a person's
  // mark that a step outside yaks.app is done (blockers).
  'need',
  'directions',
  'why',
  'done',
  // A space's domains and phone numbers (space-pages).
  'hostname',
  'mail_domain',
  'domain_order',
  'phone_line',
  // Their invite: its code, and each friend who signs up with
  // it and builds (account-rows `invitePage`).
  'referral_code',
  'referral',
  'rewarded',
]

// These fields move a release or its draft without changing which apps a
// person can reach, the commit it is made of (versions.ts `gitApp`) among
// them. Only the app's draft and the listings of its own space draw the
// release. A rename, move or access change still reaches the other directory
// views that depend on the app.
let RELEASE = new Set([
  'version',
  'commit',
  'git_slug',
  'source',
  'declaration',
  'script',
  'worker',
  'lenses',
  'fence',
  'draft',
  'followed',
])
let releaseOnly = (b: Bundle) =>
  b.app && typeof b.app == 'object'
    ? Object.keys(b.app).length > 0 &&
      Object.keys(b.app).every((key) => RELEASE.has(key))
    : !('app' in b) && !!b.last_deploy

// Which personal lines draw a directory change, with the spaces of the
// release-only patches read once for the commit.
type PersonChanges = {
  scopedApps: string[]
  presence: (string | null)[]
  credentials: string[]
  affects: (line: string, spaces: ReadonlySet<string | null>, scope?: {
    owners: ReadonlySet<string>
    person?: string | null
  }) => boolean
}

export let personChanges = (bundles: Bundle[]): PersonChanges => {
  let apps = bundles.filter((b) => 'app' in b || 'last_deploy' in b)
  let releases = apps.filter(releaseOnly).map((b) => b.entity.eid)
  let bindings = bundles.filter((b) => 'connection_binding' in b).map((b) =>
    b.entity.eid
  )
  let reachability = apps.length != releases.length
  // A release names the open draft it closed. Its tombstone only moves
  // the released app's draft and the listings already scoped by the release.
  let closed = new Set(bundles.flatMap(({ deploy }) => {
    let { app, draft } = (deploy ?? {}) as { app?: string; draft?: string }
    return app && draft && releases.includes(app) ? [draft] : []
  }))
  let relevant = closed.size
    ? bundles.filter((b) => !dead(b) || !closed.has(b.entity.eid))
    : bundles
  let other = reachability ||
    relevant.some((b) => blind(b) || DIRECTORY_VIEWS.some((key) => key in b))
  let linked = relevant.filter((b) => 'connection' in b)
  // An owner change can move an account away as well as adding it elsewhere.
  // The committed row can only name its current owner.
  let movedOwner = linked.some((b) =>
    !b.connection || 'owner' in (b.connection as object)
  )
  // How a connection stands is its credential and the marks its calls left
  // (@yaks/connections `standing`), each written apart from the connection.
  let connections = reachability ||
    relevant.some((b) =>
      blind(b) ||
      [
        'connection',
        'secret',
        'answered',
        'refused',
        'uses',
        'why',
        'mcp_server',
        'app_permission',
        'recovery',
        'recovery_next',
      ].some((key) => key in b)
    )
  let homed = bundles.filter((b) => 'home' in b).map((b) => b.entity.eid)
  // Model reservations and settlements move the paying space's month.
  // Its payment views read the meter and overage. Other directory views do
  // not need to reread their seats on every model call.
  let spending = new Set(
    bundles.filter((b) => 'meter' in b || 'overage' in b)
      .map((b) => b.entity.eid),
  )
  let invoices = new Set(
    bundles.filter((b) => 'plan_invoice' in b || 'invoice_attempt' in b)
      .map((b) => b.entity.eid),
  )
  let loans = bundles.some((b) => 'donation_loan' in b)
  let presence = [
    ...new Set(
      bundles.flatMap((b) =>
        'whereabouts' in b
          ? [(b.whereabouts as { person?: string } | null)?.person ?? null]
          : []
      ),
    ),
  ]
  return {
    scopedApps: other && connections
      ? []
      : [...new Set([...releases, ...homed, ...bindings])],
    presence: other ? [] : presence,
    credentials: other && connections ? [] : [
      ...new Set(
        relevant.filter((b) =>
          'connection' in b || 'secret' in b || 'provisional' in b ||
          'failed' in b || 'answered' in b || 'refused' in b
        ).map((b) => b.entity.eid),
      ),
    ],
    affects: (
      line: string,
      spaces: ReadonlySet<string | null>,
      scope?: { owners: ReadonlySet<string>; person?: string | null },
    ) => {
      if (
        line == ACCOUNT &&
        relevant.some((b) => b.entity.eid == scope?.person && 'desk_skin' in b)
      ) return true
      let draft = draftedApp(line)
      if (draft != undefined) return relevant.some((b) => draftMoved(b, draft))
      let space = releaseSpace(line)
      if (space && spaces.has(space)) return true
      if (movedSpace(line) != undefined) {
        // A borrowing space can draw credentials held by another space.
        return connections || !!scope?.owners.size
      }
      // A space's blockers move with its connections and the donation
      // access it grants as well as its seller, needs and apps.
      if (blockersSpace(line) != undefined) {
        return other || connections || loans || !!scope?.owners.size
      }
      if (
        line == CHAT_LINKS && linked.length &&
        (movedOwner || scope?.person && scope.owners.has(scope.person))
      ) return true
      let payment = paymentPart(line)
      return other || !!payment &&
          (spending.has(payment.space) || payment.part == 'selling' && loans ||
            payment.part == 'planCard' && invoices.has(payment.space))
    },
  }
}
