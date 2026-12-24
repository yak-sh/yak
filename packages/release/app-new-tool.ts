import { fresh, titled } from '@yaks/platform/address-arguments'
import { commandRef } from '@yaks/tools/errors'
import { access, occupiedAt, taking, told } from '@yaks/platform/app-address'
import { born, paused } from '@yaks/platform/app-birth'
import { appStarter } from './app-starter.ts'
import { type Answer, type AppWork } from './app-tools.ts'
import { acting, vouched } from '@yaks/platform/caller'
import { type App } from '@yaks/platform/directory-types'
import { toolDraft } from './draft-choice.ts'
import { landedIn, wroteAt } from './draft-files.ts'
import { appUrl, spaceHost } from '@yaks/platform/host'
import { HELD } from '@yaks/platform/site-preview'
import { appsFull } from '@yaks/platform/standing'
import { type Reach } from '@yaks/platform/tool-reach'
import { withoutKit } from '@yaks/platform/toolkit'
import { type Bundle, type Comp } from '@yaks/graph'
import { refuse } from '@yaks/tools/arguments'
import { background, caught } from '@yaks/workerd/defects'

/** Make an app in a space, with the UI kit's starter staged in a draft. */
export let made = async (
  reach: Reach,
  work: AppWork,
  args: Comp,
): Promise<Answer> => {
  let { making, site } = work
  let host = await making.release()
  let { space, who } = await reach.space(args, true)
  paused(space, site)
  let s = fresh(args.slug, 'slug')
  let previews = making.previewing(space)
  let chosen = args.access == null ? 'private' : access(args.access)
  if (chosen == 'friends' && who.role != 'owner') {
    throw refuse('access', `not an owner of ${space.slug}`)
  }
  let row = born(space, s, {
    title: titled(args.title),
    access: chosen,
    previews,
  })
  // What the space has. Being first claims nothing (T-33040). Until somebody says which app
  // is the front page, the space's bare hostname lists the apps its
  // visitor may open; which app opens there is a choice, and arrival
  // order is not a choice anyone made. Said in the answer, because
  // nothing else tells a person the front page is theirs to set. The
  // active roster already carries the front page.
  // Who made it (M-31958): an agent's row is written beside the reads.
  let maker = acting(who)
  let [had] = await Promise.all([
    host.directory.apps(space),
    maker.rows.length && host.directory.stamp({ entities: maker.rows }),
  ])
  let apps = had.filter((a) => !a.trashed)
  let front = apps.find((app) => app.home)
  let existing = apps.find((a) => a.slug == s)
  if (existing) throw await occupiedAt(work, space, existing, s)
  // The app in the trash this address last served, said in the answer:
  // taking its slug is never silent.
  let gone = had.find((a) => a.trashed && a.slugs.includes(s))
  // The plan's app ceiling (T-32758). An app costs money to keep, so this
  // is a refusal and not a warning — the warning came at 80%, on the
  // unseen channel (unseen.ts `ceiling`).
  let full = appsFull(space, had, site)
  if (full) throw refuse('limit', full)
  making.start((row.app as { store: string }).store)
  let claims = await taking(work, space, s, who, undefined, had)
  let entities: Bundle[] = [...claims, row]
  let applied = await host.directory.apply({ entities }, vouched(maker.who))
  let eid = applied.find((row) => row.app)?.entity.eid
  if (!eid) throw new Error('app creation returned no identity')
  // The preview mark is the platform's to write (directory-vocab.ts).
  if (previews) {
    await host.directory.stamp({
      entities: [{ entity: { eid }, preview: previews }],
    })
  }
  making.renew()
  let app: App
  if (work.reacquire) {
    let current = await work.reacquire(space, { eid }, false)
    space = current.space
    who = current.who
    app = current.app!
  } else {
    let pair = await host.directory.appAt(eid)
    if (!pair || pair.space.eid != space.eid) {
      throw refuse('missing', 'the new app no longer exists here')
    }
    app = pair.app
    making.entered?.(app)
  }
  // Its schema is laid now, behind the answer (T-143070), in the object
  // started beside the directory's write: the person's first write or
  // deploy waited most of a second on both.
  background(
    host.store(space, app)('/graph').then(
      (r) => r.body?.cancel(),
      (e) => caught(e, { tool: 'app_new', space: space.slug, app: s }),
    ),
  )
  if (!apps.length) {
    await making.first()
  }
  // `starter: false` is what older callers sent for a blank app.
  let blank = args.blank === true || args.starter === false
  let starter = blank ? null : await wroteAt(
    await making.drafting(),
    space,
    app,
    who,
    Object.entries(appStarter(app.title)).map(([path, content]) => ({
      path,
      bytes: new TextEncoder().encode(content),
    })),
    host.clock,
    toolDraft(
      (draft) =>
        commandRef('app_files', {
          space: space.slug,
          app: s,
          op: 'list',
          draft,
        }),
      null,
      making.clock,
    ),
  )
  // No link to hand on yet (T-135905): its address serves nothing until
  // a version is released, so the text says not to give it, and
  // app_deploy's answer carries it once the page answers. The data keeps
  // `url` beside `deployed: false`, as the published listing promises
  // (T-136005).
  return {
    text: `app ${space.slug}/${s} (${app.eid}) is made but not deployed: ` +
      'its address serves nothing yet, so do not tell the person it ' +
      'exists or give them a link. app_files writes it, and app_deploy ' +
      `releases it and answers its link. ${told(app.access)}. ${
        previews ? HELD(previews.site) + ' ' : ''
      }https://${spaceHost(site, space.slug)}/ ${
        front ? `opens ${front.slug}` : "lists the space's apps"
      } — app_set(app, home: true) makes this one the front page there${
        gone
          ? `. ${s} last served ${gone.title} (${gone.eid}), which is in ` +
            `the trash; app_restore(app: '${gone.eid}') brings it back ` +
            'at another address'
          : ''
      }${
        starter
          ? "\nThe UI kit starter is staged. Keep its index.html and draw the app's views in main.tsx from @yaks/ui. Its page module asks for the kit's controls (wearStock from @yaks/ui/stock). A look of its own is its theme: open style-guide in the draft, then set the tokens in theme.css (guide with page kits)." +
            landedIn(app, who, starter.draft, starter.drafts)
          : `\nThe app is blank, for a site built elsewhere. ${
            withoutKit(host.toolkit)
          }`
      }`,
    space,
    value: {
      eid: app.eid,
      url: appUrl(space, app, site),
      deployed: false,
      ...(starter && { draft: starter.draft }),
    },
  }
}
