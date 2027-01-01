import type { Comp } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import { commandRef, refusalWords } from '@yaks/tools/errors'
import type { Runs } from '@yaks/graph/tools'
import { saying } from '@yaks/tools/value'
import type { SpaceReach } from './space-mutations-tools.ts'
import { flag, refuse, text } from '@yaks/tools/arguments'
import {
  forgotten,
  freshSpace,
  lost,
  slug,
  titled,
} from '@yaks/connector/address-arguments'
import { vouched, type Who } from '@yaks/platform/caller'
import type { Space } from '@yaks/platform/directory-types'
import { mailFrom, spaceHost, subdomainMail } from '@yaks/platform/host'
import { VISITOR_CALLS, VISITORS } from '@yaks/billing/meter'
import { RECOGNITION_TERMS } from '@yaks/face/terms'
import { paid as paying } from '@yaks/platform/plans'
import { extraSaid, tooManySpaces } from '@yaks/billing/standing'
import { logoAt, logoBase64 } from '@yaks/blob/space-logo'

let roomFor = async (reach: SpaceReach) => {
  let { held, allowed, canCreate } = await reach.dir.spaceRoom(reach.person)
  if (!canCreate) {
    throw refuse('limit', tooManySpaces(held, reach.host, allowed))
  }
}

let UNLOGO = 'none'

// The picture space_set's `logo` or `logo_base64` names: its stream, null to
// take the logo off, or undefined where neither came.
let logoSent = async (
  attachment: SpaceReach['attachment'],
  space: Space,
  args: Comp,
  who: Who,
) => {
  if (args.logo != null && args.logo_base64 != null) {
    throw refuse('arguments', 'one of logo or logo_base64')
  }
  if (args.logo_base64 != null) {
    return logoBase64(text(args.logo_base64, 'logo_base64'))
  }
  if (args.logo == null) return undefined
  let id = text(args.logo, 'logo')
  if (id == UNLOGO) return null
  if (!/^https?:/i.test(id)) return attachment(space, id, who)
  let read = await logoAt(id)
  if (typeof read == 'string') throw refuse('arguments', read)
  return read
}

let create = async (reach: SpaceReach, args: Comp) => {
  let s = freshSpace(args.slug, 'slug')
  let taken = await reach.dir.space(s)
  if (taken) {
    // Shared space addresses remain held while in trash.
    let mine = taken.trashed &&
      await reach.dir.role(taken, reach.person) == 'owner'
    throw refuse(
      'conflict',
      mine
        ? refusalWords(
          `${s} is in the trash — `,
          commandRef('space_restore', { space: s }),
          ' brings it back whole',
        )
        : `space ${s} is taken`,
    )
  }
  // An address another space has left is free (D-131924): it redirected
  // there until now, and from this write on it is this space's alone
  // (directory.ts `claimed`).
  let was = await reach.dir.formerly(s)
  await roomFor(reach)
  // The space with its handle, its owner, and the owner's person row in
  // one batch (directory.ts `mint`). Once identity writes that row at
  // sign-in (T-32327) it changes nothing and apply drops it.
  let eid = await reach.dir.mint(
    reach.person,
    s,
    titled(args.title),
    vouched(reach.caller),
    args.operator == null ? {} : { operator: text(args.operator, 'operator') },
  )
  // The mint is committed; use its identity, not a slug that can be
  // renamed/reused while acquiring this new scope.
  let space = await reach.minted(eid)
  let at = `https://${spaceHost(reach.host, s)}/`
  return {
    text: `space ${s} (${space.eid}): ${at}, its Operator is ` +
      space.operator +
      (was
        ? ' — another space lived here before and moved away, so links ' +
          'and letters still aimed at it arrive here now'
        : ''),
    space,
    value: { eid: space.eid, url: at, operator: space.operator },
  }
}

// Turning face recognition on is an owner's consent to its terms, so it runs
// only as an approval they gave (@yaks/operator/operator-approval-policy),
// which shows them, and is recorded as theirs.
let recognize = async (
  reach: SpaceReach,
  space: Space,
  who: Who,
  args: Comp,
) => {
  if (ALONE.some((name) => args[name] != null)) {
    throw refuse(
      'arguments',
      'pass face_recognition: true in a call of its own: an owner approves it',
    )
  }
  if ((await reach.dir.recognition(space.eid))?.terms == RECOGNITION_TERMS) {
    return { text: `face recognition is already on in ${space.slug}`, space }
  }
  if (who.administrative || !who.person) {
    throw refuse('access', 'Only a space owner can turn on face recognition.')
  }
  if (!reach.approved) {
    if (reach.ask) {
      return { text: await reach.ask(space, 'space_set', args), space }
    }
    throw refuse('approval', "Face recognition waits for its owner's yes.")
  }
  return {
    text: `face recognition is on in ${space.slug}`,
    space: await reach.dir.recognize(space, who.person, vouched(who)),
  }
}

// What space_set changes beside face recognition.
let ALONE = [
  'slug',
  'title',
  'forget',
  'visitors',
  'visitor_calls',
  'logo',
  'logo_base64',
  'public_name',
  'byline',
  'badge',
  'files_extra',
]

let set = async (reach: SpaceReach, args: Comp) => {
  let { space, who } = await reach.own(args)
  let faces = args.face_recognition == null
    ? null
    : flag(args.face_recognition, 'face_recognition')
  if (faces) return await recognize(reach, space, who, args)
  let logo = await logoSent(reach.attachment, space, args, who)
  let to = args.slug == null ? null : freshSpace(args.slug, 'slug')
  let title = args.title == null ? null : titled(args.title)
  let drop = args.forget == null ? null : slug(args.forget, 'forget')
  let share = args.visitors == null ? null : Number(args.visitors)
  let calls = args.visitor_calls == null ? null : Number(args.visitor_calls)
  let welcoming = share != null || calls != null
  let publicName = args.public_name == null ? null : !!args.public_name
  let byline = args.byline == null ? null : !!args.byline
  let badge = args.badge == null ? null : !!args.badge
  let extra = args.files_extra == null ? null : Number(args.files_extra)
  if (extra != null && reach.host.commerceRestricted) {
    throw refuse(
      'arguments',
      'This connector cannot change paid storage allowances.',
    )
  }
  if (extra != null && !(Number.isInteger(extra) && extra >= 0)) {
    throw refuse('arguments', 'files_extra is a whole number of GB')
  }
  if (
    to == null && title == null && drop == null && !welcoming &&
    logo === undefined && publicName == null && byline == null &&
    badge == null && extra == null && faces == null
  ) {
    throw refuse(
      'arguments',
      'nothing to change: pass slug, title, forget, visitors, ' +
        'visitor_calls, logo, public_name, byline, badge, files_extra, or ' +
        'face_recognition',
    )
  }
  let moving = to != null && to != space.slug
  if (drop != null) forgotten(space.slug, space.slugs, drop)
  if (moving) {
    let taken = await reach.dir.space(to!)
    if (taken) throw refuse('conflict', `space ${to} is taken`)
  }
  // The write the Settings page's Logo card makes (logo.ts `logoed`),
  // first, so a picture that cannot be a logo changes nothing else.
  if (logo !== undefined) {
    let no = await reach.logo(space, logo, who)
    if (no) throw refuse('arguments', no)
    space = (await reach.dir.at(space.eid)) ?? space
  }
  // One directory write and nothing else (directory.ts `rename`): every
  // key the space keeps in the bucket roots at its handle, which a move
  // leaves alone (D-131924), as it leaves its apps' handles, a custom
  // domain (which names an eid), memberships, grants and analytics. The
  // address it leaves keeps answering, as a permanent redirect with the
  // path kept (apps.ts `served`), letters to `<was>.<app>@yaks.app` still
  // arrive (@yaks/mail/mailboxes), and hooks and clones aimed there are
  // served — until another space takes the name, which is anyone's to
  // take, or the owner forgets it.
  let now = to == null && title == null && drop == null
    ? space
    : await reach.dir.rename(
      space,
      { slug: to, title, forget: drop },
      vouched(who),
    )
  if (publicName != null && publicName != !!now.publicName) {
    now = await reach.dir.showSpaceName(now, publicName, vouched(who))
  }
  if (byline != null && byline != !!now.byline) {
    now = await reach.dir.byline(now, byline, vouched(who))
  }
  if (badge != null && paying(now.tier) && !badge != !!now.badgeHidden) {
    now = await reach.dir.hideBadge(now, !badge, vouched(who))
  }
  if (faces == false && now.faceRecognition) {
    now = await reach.dir.recognize(now, null, vouched(who))
  }
  if (extra != null && extra != (now.extraFiles ?? 0)) {
    now = await reach.dir.storesMore(now, extra, vouched(who))
  }
  if (welcoming) {
    now = await reach.dir.welcome(
      now,
      { percent: share, calls },
      vouched(who),
    )
  }
  return {
    text: `space ${now.slug}${title == null ? '' : ` "${title}"`}: ` +
      `https://${spaceHost(reach.host, now.slug)}/` +
      (moving
        ? ` — moved from ${spaceHost(reach.host, space.slug)}, which ` +
          'redirects here, with letters to ' +
          `${mailFrom(space.slug, '<app>', reach.host)}` +
          (subdomainMail(reach.host, space)
            ? ` and at ${subdomainMail(reach.host, space)}`
            : '') +
          ' still arriving, ' +
          `until another space takes the name ${space.slug}: it is free ` +
          'for anyone now. Give people the new address; every app moved ' +
          'with the space' +
          (subdomainMail(reach.host, space)
            ? `, and mail at ${spaceHost(reach.host, now.slug)} is set up ` +
              'with its next email'
            : '')
        : '') +
      (drop == null ? '' : ` — ${lost(`${spaceHost(reach.host, drop)}`)}`) +
      (logo === undefined
        ? ''
        : logo
        ? ' — it wears the logo now, beside its name and as the icon of ' +
          'each of its apps with none of its own'
        : ' — its logo is off, and its first letter stands in its place') +
      (publicName == null
        ? ''
        : publicName
        ? ' — the space name is visible even without publicly listed apps'
        : ' — the space name is hidden when no apps are publicly listed') +
      (byline == null
        ? ''
        : !byline
        ? ` — its apps' pages no longer say "Website by yaks.app"`
        : paying(now.tier)
        ? ` — its apps' pages say "Website by yaks.app" at their foot`
        : ` — its apps' pages will say "Website by yaks.app" at their ` +
          'foot once it is on a paid plan') +
      (badge == null
        ? ''
        : !paying(now.tier)
        ? ' — the badge switch is available on paid plans'
        : badge
        ? ' — the badge is on for apps at yaks.app addresses'
        : ' — the badge is off') +
      (faces == null
        ? ''
        : ' — face recognition is off, and the face templates it kept are ' +
          'deleted') +
      (extra == null ? '' : ` — ${
        extraSaid(now) ??
          (extra && !paying(now.tier)
            ? `it may hold ${extra} GB more of photos and files once ` +
              'it is on a paid plan'
            : 'it holds no photos and files past its plan')
      }`) +
      (welcoming
        ? ` — its apps' visitors may spend ` +
          `${now.visitors ?? VISITORS}% of its model and voice budget ` +
          `each month, and one visitor ` +
          `${now.visitorCalls ?? VISITOR_CALLS} model calls a day`
        : ''),
    space: now,
  }
}

/** The settings tools declared in space-mutations.vocab.json. */
export let runs = (reach: SpaceReach): Runs => ({
  space_new: async (call) => {
    let out = await create(reach, argsOf(call))
    reach.reported(out.space)
    return saying(out.text, out.value)
  },
  space_set: async (call) => {
    let out = await set(reach, argsOf(call))
    reach.reported(out.space)
    return saying(out.text)
  },
})
