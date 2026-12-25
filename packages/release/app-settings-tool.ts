import { mediaTypeOf } from '@yaks/blob'
import type { Bundle, Comp } from '@yaks/graph'
import { flag, refuse, text } from '@yaks/tools/arguments'
import { commandRef, refusalWords } from '@yaks/tools/errors'
import {
  forgotten,
  fresh,
  lost,
  slug,
  titled,
} from '@yaks/connector/address-arguments'
import { access, taking, told } from '@yaks/directory/app-address'
import { ON_FAIL, onFail, testsSaid } from '@yaks/directory/app-test-setting'
import type { Answer } from '@yaks/platform/app-answer'
import type { Directory } from '@yaks/directory/directory'
import type { Host } from '@yaks/platform/host'
import type { Who } from '@yaks/platform/caller'
import type { Trash } from '@yaks/directory/app-trash-tools'
import type { Actor } from '@yaks/graph'
import { vouched } from '@yaks/platform/caller'
import { homing, kept } from '@yaks/directory/directory'
import { addresses, META } from '@yaks/platform/directory-names'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Join } from '@yaks/store/manifest'
import { ownedPrefix } from '@yaks/blob/file-root'
import { globs } from '@yaks/serving/home-globs'
import { appUrl, spaceHost } from '@yaks/platform/host'
import { sandboxing } from '@yaks/platform/installs'
import { joinErrors } from '@yaks/store/manifest'
import { HELD } from './site-preview.ts'
import { chatAccess } from '@yaks/dashboard/space-apps'
import type { Reach } from '@yaks/platform/tool-reach'
import { shaOf, unshot } from '@yaks/blob/upload-address'

type SettingsWork = {
  directory: Pick<
    Directory,
    'home' | 'apply' | 'stamp' | 'app' | 'apps' | 'claimApp' | 'former'
  >
  site: Host
  trash: Pick<Trash, 'discard'>
  definitions: (
    space: Space,
    app: App,
  ) => Promise<Parameters<typeof joinErrors>[1]>
  reacquire?: (
    space: Space,
    app: Pick<App, 'eid'>,
    over: boolean,
  ) => Promise<{ space: Space; app?: App; who: Who }>
  showcase: {
    skipping: (
      reach: Pick<Reach, 'admin'>,
      args: Comp,
    ) => Promise<Actor | null>
    ask: (space: Space, app: App, skip: Actor | null) => Promise<string>
    withdraw: (app: App) => Promise<string | null>
  }
}

// A CSS colour (apps.ts `manifesting`/`pinned`, T-33055) — a hex triple like
// `#4c773e`, an `rgb()`/`hsl()` function, or a named colour. Loose enough for
// any of those, tight enough that it can never break out of the HTML
// attribute it is woven into unescaped.
let CSS_COLOR = /^[#a-zA-Z0-9(),.%\s-]{1,64}$/
let color = (v: unknown, what: string) => {
  let s = text(v, what).trim()
  if (!CSS_COLOR.test(s)) {
    throw refuse('arguments', `${what}: a CSS colour like #4c773e`)
  }
  return s
}

// The `join` app_set was given, checked against the words the app declares,
// or null for {}: what the row's component becomes.
let joining = async (
  { definitions }: Pick<SettingsWork, 'definitions'>,
  space: Space,
  app: App,
  given: unknown,
): Promise<Join | null> => {
  if (given && typeof given == 'object' && !Object.keys(given).length) {
    return null
  }
  let defs = await definitions(space, app)
  let wrong = joinErrors(given, defs)
  if (wrong.length) throw refuse('arguments', `join: ${wrong.join('; ')}`)
  return given as Join
}

/** Change what an app is called, where it answers, who it is open to and how
 * it looks. */
export let settings = async (
  reach: Reach,
  work: SettingsWork,
  args: Comp,
): Promise<Answer> => {
  let skip = await work.showcase.skipping(reach, args)
  let at = await reach.app(args, true, !!skip)
  let { space, app, who } = at
  let title = args.title == null ? null : titled(args.title)
  let to = args.slug == null ? null : fresh(args.slug, 'slug')
  let open = args.access == null ? null : access(args.access)
  let chat = chatAccess(args.chat)
  if (
    (open == 'friends' || app.access == 'friends' && open) &&
    who.role != 'owner'
  ) {
    throw refuse('access', `not an owner of ${space.slug}`)
  }
  if (open && open != 'private' && app.preview) {
    throw refuse('access', HELD(app.preview.site))
  }
  let home = args.home == null ? null : flag(args.home, 'home')
  let drop = args.forget == null ? null : slug(args.forget, 'forget')
  // The globs are checked before anything is written or any file moves:
  // a refusal here has to leave the app exactly as it was (router.ts).
  let first = args.first == null ? null : globs(args.first, [META.app])
  let show = args.gallery == null ? null : flag(args.gallery, 'gallery')
  let image = args.screenshot == null
    ? null
    : args.screenshot == ''
    ? ''
    : text(args.screenshot, 'screenshot')
  let themeColor = args.theme_color == null
    ? null
    : color(args.theme_color, 'theme_color')
  let background = args.background_color == null
    ? null
    : color(args.background_color, 'background_color')
  let lead = args.signin_lead == null
    ? null
    : args.signin_lead == ''
    ? ''
    : text(args.signin_lead, 'signin_lead').replace(/\s+/g, ' ').trim()
  let wall = args.sandboxed == null ? null : flag(args.sandboxed, 'sandboxed')
  let fails = args.tests == null ? null : onFail(args.tests)
  if (fails != null && fails != args.tests) {
    throw refuse('invalid', `tests must be ${ON_FAIL.join(', ')}`)
  }
  if (
    title == null && to == null && open == null && home == null &&
    first == null && show == null && image == null && drop == null &&
    themeColor == null && background == null && lead == null &&
    wall == null && args.join == null && fails == null && chat == null
  ) {
    throw refuse(
      'arguments',
      'nothing to change: pass title, slug, access, chat, home, first, ' +
        'gallery, screenshot, theme_color, background_color, signin_lead, ' +
        'join, tests, sandboxed, forget, or all',
    )
  }
  // The space owner grants membership and decides who may spend on chat.
  if ((args.join != null || chat != null) && who.role != 'owner') {
    throw refuse('access', `not an owner of ${space.slug}`)
  }
  let join = args.join == null
    ? undefined
    : await joining(work, space, app, args.join)
  // Whether a copy is walled off from its space is the space owner's: what
  // letting it out costs is everything in the space
  // (@yaks/platform/installs).
  if (wall != null) {
    if (who.role != 'owner') {
      throw refuse('access', `not an owner of ${space.slug}`)
    }
    if (!app.installed) {
      throw refuse(
        'conflict',
        `${space.slug}/${app.slug} was not installed from anywhere — ` +
          "the space's own apps are never sandboxed",
      )
    }
  }
  // Letting an address go is the space owner's, the way the front page is:
  // what it costs is every link anybody was ever given to it, and an
  // editor writes the app rather than deciding what its addresses are.
  if (drop != null) {
    if (who.role != 'owner') {
      throw refuse('access', `not an owner of ${space.slug}`)
    }
    forgotten(app.slug, app.slugs, drop)
  }
  // Being shown is the space owner's, the way publishing is: an editor
  // writes the app, and putting it on our own front page is not that.
  if (show != null && who.role != 'owner') {
    throw refuse('access', `not an owner of ${space.slug}`)
  }
  if (image != null) {
    if (who.role != 'owner') {
      throw refuse('access', `not an owner of ${space.slug}`)
    }
    if (image == '' && app.gallery?.listedAt && show != false) {
      throw refuse(
        'conflict',
        'withdraw the gallery listing before clearing its screenshot',
      )
    }
    if (image) {
      let sha = shaOf(image)
      if (!sha) throw refuse('arguments', unshot(image, space, app))
      image = sha
      let { objects, prefix } = at.kept()
      let bytes = await objects.read(prefix + image)
      if (!bytes || !mediaTypeOf(bytes)) {
        throw refuse('missing', unshot(image, space, app))
      }
    }
  }
  // Which app the bare hostname opens is the SPACE's, not this app's:
  // everyone who is given the space lands there, so it is the owner's
  // to move, the way publishing and membership are (`ownsApp` above).
  if (home != null && who.role != 'owner') {
    throw refuse('access', `not an owner of ${space.slug}`)
  }
  let moving = to != null && to != app.slug
  let claims = moving ? await taking(work, space, to!, who, app.eid) : []
  // The address it leaves keeps answering, as a permanent redirect to the
  // new one: a page already open on a phone writes to the old address for
  // as long as it stays open, and a link someone was given is forever
  // (C-32574 item 4, where a rename broke every open tab in silence).
  let had = kept(app.slug, app.slugs, moving, drop)
  // The address changes; its files and store keep their identities.
  let entities: Bundle[] = [...claims]
  if (
    title != null || moving || open || had || themeColor != null ||
    background != null || wall != null || image != null ||
    join !== undefined || fails != null || chat != null
  ) {
    entities.push({
      entity: { eid: app.eid },
      ...(fails == null ? {} : { testing: { fail: fails } }),
      ...(wall == null ? {} : { installed: sandboxing(wall) }),
      ...(title == null ? {} : { doc: { title } }),
      ...(moving || open || chat != null
        ? {
          app: {
            ...(moving ? { slug: to!, files: ownedPrefix(space, app) } : {}),
            ...(open ? { access: open } : {}),
            ...(chat != null ? { chat } : {}),
          },
        }
        : {}),
      ...(had ? { former: addresses(had) } : {}),
      ...(image == null ? {} : { screenshot: image ? { blob: image } : null }),
      ...(join === undefined ? {} : { join: { policy: join } }),
      ...(lead == null ? {} : { signin_page: lead ? { lead } : null }),
      ...(themeColor != null || background != null
        ? {
          theme: {
            ...(themeColor != null ? { theme_color: themeColor } : {}),
            ...(background != null ? { background_color: background } : {}),
          },
        }
        : {}),
    })
  }
  // The globs are properties of the word that says which app is home
  // (vocab.ts), so an app that is not the front page has nowhere to put
  // them — and routing another app's paths from a page nobody is served
  // is a rule that would never fire. Said rather than silently kept.
  if (first?.length && home == false) {
    throw refuse(
      'arguments',
      'a front page routes first; home: false routes nothing',
    )
  }
  if (first != null && home == null && !app.home) {
    throw refuse(
      'conflict',
      refusalWords(
        `${space.slug}/${app.slug} is not the front page — `,
        commandRef('app_set', { space: space.slug, app: app.slug, home: true }),
        ' makes it one, and it routes from there',
      ),
    )
  }
  // Moving the front page is one batch that takes the word off the app
  // that had it and puts it on this one, which is what keeps a space to
  // one (directory.ts `homing`). The write empties the directory's cache,
  // so the hostname answers the new front page on the next request rather
  // than a TTL later. `home: false` is about this app: a space whose front
  // page is some other app keeps the one it has.
  if (home == false) {
    if (app.home) entities.push(...homing(app, null))
  } else if (home || first != null) {
    entities.push(
      ...homing(await work.directory.home(space), app, first),
    )
  }
  let write = join === undefined && chat == null
    ? work.directory.apply
    : work.directory.stamp
  await write({ entities }, vouched(who))
  let now: App
  if (work.reacquire) {
    let current = await work.reacquire(space, app, !!skip)
    space = current.space
    who = current.who
    now = current.app!
  } else now = (await work.directory.app(space, to ?? app.slug))!
  // The gallery, after the rest: what the letter names is the app as it
  // stands when the ask goes, title and address included, so a rename in
  // the same call is already in it.
  let shown: string | null = null
  if (show) shown = await work.showcase.ask(space, now, skip)
  else if (show == false) shown = await work.showcase.withdraw(now)
  return {
    text: `app ${space.slug}/${now.slug}${
      title == null ? '' : ` "${title}"`
    }: ${appUrl(space, now, work.site)}${
      moving ? ` (moved from /${app.slug}/, which now redirects here)` : ''
    }${open ? ` — ${told(open)}` : ''}${
      chat == null ? '' : ` — Operator chat: ${now.chat ?? 'off'}`
    }${
      // What the app is now, off the row just read back: `home: false` on
      // an app that was never the front page changes nothing, and saying
      // it did would be a sentence the address disagrees with.
      home == null || now.home == app.home
        ? ''
        : now.home
        ? ` — it is the front page now: https://${
          spaceHost(work.site, space.slug)
        }/ ` +
          'opens it'
        : ` — no longer the front page: https://${
          spaceHost(work.site, space.slug)
        }/ ` +
          "lists the space's apps again until another one is set home"}${
      // Read off the row that was just written, never off what arrived:
      // the sentence says what the app is now (directory.ts `appOf`).
      first == null
        ? ''
        : now.first.length
        ? ` — it answers ${now.first.join(', ')} before the apps that own them`
        : ' — it answers no path before the app that owns it'}${
      shown ? ` — ${shown}` : ''
    }${
      image == null
        ? ''
        : image
        ? ` — screenshot: ${appUrl(space, now, work.site)}api/blob/${image}`
        : ' — screenshot cleared'
    }${
      wall == null
        ? ''
        : wall
        ? ' — sandboxed: it runs in its own origin and reaches only its ' +
          'own data; its next release (app_deploy) plants every word it ' +
          'declares in its own store'
        : " — it runs like the space's own apps, and can read and " +
          'change everything in this space; app_set(sandboxed: true) ' +
          'walls it off again'
    }${
      themeColor == null && background == null ? '' : ` — colours set: ${
        [
          themeColor == null ? '' : `theme ${themeColor}`,
          background == null ? '' : `background ${background}`,
        ].filter(Boolean).join(', ')
      }`
    }${fails == null ? '' : ` — ${testsSaid(fails)}`}${
      join === undefined
        ? ''
        : join
        ? ` — eligible people may join as ${join.role ?? 'viewer'}`
        : app.installed
        ? ' — nobody joins it without an invitation now'
        : " — join: it answers its own vocab.json's word again, if it says one"
    }${
      drop == null
        ? ''
        : ` — ${lost(`${spaceHost(work.site, space.slug)}/${drop}/`)}`
    }`,
    space,
  }
}
