import { fresh, slug } from '@yaks/platform/address-arguments'
import { taking } from '@yaks/platform/app-address'
import { born, paused } from '@yaks/platform/app-birth'
import {
  copied,
  copyMessage,
  installing,
  offered,
  offeredWords,
  releaseAt,
  UNVETTED,
  vetting,
} from './app-copies.ts'
import { released } from '@yaks/platform/app-release'
import { type Answer } from '@yaks/platform/app-tools'
import type { Publishing } from './tools.ts'
import { acting, vouched } from '@yaks/platform/caller'
import { RESERVED } from '@yaks/platform/directory-names'
import { clamped, installOf } from '@yaks/platform/directory'
import { reputation, reputed } from './gallery-reputation.ts'
import { appUrl } from '@yaks/platform/host'
import { landing } from '@yaks/platform/installs'
import { pinned } from './copy-rules.ts'
import { owing, Unbought } from '@yaks/platform/purchases'
import { HELD } from '@yaks/platform/site-preview'
import { appsFull } from '@yaks/platform/standing'
import { type Reach } from '@yaks/platform/tool-reach'
import { addressed, own } from '@yaks/platform/versions'
import { adopt, installableVisit, unadopt } from '@yaks/platform/visits'
import { type Bundle, type Comp } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { flag, refuse } from '@yaks/tools/arguments'
import { commandRef, refusalWords } from '@yaks/tools/errors'
import { caught } from '@yaks/workerd/defects'

/** Copy a published app, or a skill, into the caller's space. */
export let installed = async (
  reach: Reach,
  work: Publishing,
  args: Comp,
): Promise<Answer> => {
  let { making, site } = work
  let host = await making.release()
  let name = slug(args.name, 'name')
  let visiting = args.visit != null && flag(args.visit, 'visit')
  // `offered` may still name a trashed app by its published handle;
  // it is not on offer until restored. Its owner-scoped slug is free.
  let offer = making.sold ?? await host.directory.offered(name)
  let skill = offer ? null : await host.directory.skillOffered({ name })
  if (skill) return await work.gallery.skills.installed(args, skill.skill)
  if (
    !offer?.app.published ||
    !making.sold && (offer.app.trashed || offer.space.trashed)
  ) {
    throw refuse(
      'missing',
      refusalWords(
        `nothing is published as ${name} — `,
        commandRef('app_published'),
        ` lists what is on ` +
          'offer',
      ),
    )
  }
  // The store this browser was given at the published app
  // (@yaks/platform/visits), which the copy takes over rather than starting
  // from the seed. The directory must also name this person as its claimant.
  let via = visiting ? work.instrument : undefined
  let kept = via
    ? await installableVisit(
      making.visits,
      work.person,
      via,
      offer.app.eid,
    )
    : null
  if (visiting && !kept) {
    throw refuse(
      'missing',
      refusalWords(
        `this account has no visit to keep at ${name} in this browser — `,
        commandRef('app_install'),
        ' without visit gets a copy of its own',
      ),
    )
  }
  if (kept?.adopted) {
    let had = await host.directory.appAt(kept.adopted)
    if (had && !had.app.trashed && !had.space.trashed) {
      return {
        text: `what this browser made at ${name} is already ` +
          `${had.space.slug}/${had.app.slug}: ${
            appUrl(had.space, had.app, site)
          }`,
        value: {
          app: had.app.slug,
          url: appUrl(had.space, had.app, site),
          version: had.app.installed?.version ?? had.app.version,
        },
        space: had.space,
      }
    }
    throw refuse(
      'conflict',
      refusalWords(
        `what this browser made at ${name} became an app that is now in `,
        'the trash — ',
        commandRef('app_restore'),
        ' brings it back',
      ),
    )
  }
  // The roles the copy starts with, read from the publisher's store. It can
  // be cold, so the read goes beside everything up to the first write.
  let roles = making.roles(offer.space, offer.app)
  roles.catch(() => {})
  let { space, who } = await reach.space(args, true)
  paused(space, site)
  // An installed app costs what any other does, so it is counted like any
  // other (T-32758) — the same refusal app_new gives. A visit's store
  // waits for an install that fits.
  let full = appsFull(space, await host.directory.apps(space), site)
  if (full) throw refuse('limit', full)
  // A priced app is paid for before its copy is made (D-464), and only by
  // a space that could take the copy, so nobody pays to be refused above.
  let now = making.clock?.now() ?? Date.now()
  if ((await owing(host.directory, offer, [space], work.person, now)).length) {
    if (site.commerceRestricted) {
      throw refuse(
        'conflict',
        'This app requires an existing purchase. Nothing was installed or charged.',
      )
    }
    throw new Unbought(name, offer.app.published.price!, space, site)
  }
  // The address the copy takes: the source app's own slug, not the
  // published name. An app is written at its own address — a page that
  // names `/chores/api/client.js`, an app that reaches a sibling by name
  // — so a copy landing at `chore-chart` is renamed out from under its
  // own files (C-32905 items 1 and 3). The kernel's `<base>` (apps.ts)
  // is what makes a page written relatively survive either way; this is
  // so the address reads like the app, and so an app written the old
  // absolute way still works. The published name is the fallback when
  // that address is spoken for here, numbered if both are taken, and
  // `as` is still the last word. A new app supersedes an old redirect.
  let vacant = async (at: string) => {
    let held = await host.directory.app(space, at)
    return !RESERVED.has(at) && (!held || !!held.trashed)
  }
  let s = await landing(
    offer.app.slug,
    name,
    vacant,
    args.as == null ? null : fresh(args.as, 'as'),
  )
  // The copy's object starts as soon as its address is known, since the
  // release waits on it longest (T-8452).
  let previews = making.previewing(space)
  let birth = born(space, s, {
    title: clamped(offer.app.title),
    access: offer.app.access,
    kept,
    previews,
  })
  making.start((birth.app as { store: string }).store)
  let claims = await taking(work, space, s, who)
  let version = installing(offer, args.version)
  let theirs = await host.directory.deploys(offer.app)
  let release = releaseAt(theirs, version)
  let message = await copyMessage(
    host.directory,
    making.imported,
    offer.app,
    theirs,
    version - 1,
    version,
    args.message,
  )
  // A copy of a release the space has no reason to trust is born in the
  // sandbox (T-1857), borrowing nothing, until its owner lets it out.
  let [source, ok, definitions] = await Promise.all([
    offered(host, release),
    vetting(host.directory, space, offer, theirs),
    roles,
  ])
  let walled = !ok(release)
  // The words the copy will declare, read off the app it is copied from,
  // before anything is written. A release refuses a manifest it cannot
  // read (vocab.ts `appDoc`) — and that refusal used to arrive after the
  // app row was minted and its files copied, leaving a v0 app nobody asked
  // for in the space, counted against its ceiling (T-37809). Nothing has
  // happened yet here, so a refusal costs the installer nothing.
  let said = await offeredWords(host.raw, source)
  let accepted = Object.keys(
    host.words.appDoc(said.source ?? {}, said.file).$defs ?? {},
  )
  // The app row, born the way app_new writes one — its own eid, so its own
  // handle and its own store — plus the pin that says where the code came
  // from and which version it took. Its access is the published app's: an
  // app written to be voted on has to stay votable, and the person can
  // app_set it after.
  let row: Bundle = {
    ...birth,
    // A visit's store was seeded from the sample, and holds what they
    // made of it since.
    ...pinned(
      offer.app.eid,
      version,
      walled,
      kept ? { seeded: offer.app.demo?.version ?? null } : null,
    ),
  }
  // What the copy asks this space for: a needed connection for each one
  // the app uses, read before anything is written and written with the
  // row, so no copy is ever without them.
  let asked = await making.carried(
    space,
    { eid: row.entity.eid, slug: s },
    offer.app.eid,
  )
  let maker = acting(who)
  // The install is credited to the space that shared it, in the same
  // write as the copy, so a copy is never left uncounted.
  let took = space.eid == offer.space.eid
    ? []
    : [installOf(offer.app.eid, space.eid)]
  let entities = [...maker.rows, row, ...claims, ...asked.asks, ...took]
  // The visit is taken before the row is written, so two installs never
  // share one store, and given back if the row could not be.
  if (kept) {
    await adopt(
      making.visits,
      work.person,
      via!,
      offer.app.eid,
      kept.store,
      row.entity.eid,
    )
      .catch(
        (error) => {
          if (!(error instanceof Stale)) throw error
          throw refuse(
            'conflict',
            `the visit to ${name} changed while installing — try again`,
          )
        },
      )
  }
  let applied = await host.directory.stamp({ entities }, vouched(maker.who))
    .catch(
      async (error) => {
        if (kept) {
          await unadopt(
            making.visits,
            via!,
            offer.app.eid,
            row.entity.eid,
          )
        }
        throw error
      },
    )
  let eid = applied.find((row) => row.app)?.entity.eid
  if (!eid) throw new Error('app creation returned no identity')
  // The preview mark is the platform's to write (directory-vocab.ts).
  if (previews) {
    await host.directory.stamp({
      entities: [{ entity: { eid }, preview: previews }],
    })
  }
  making.renew()
  let pair = await host.directory.appAt(eid)
  if (!pair || pair.space.eid != space.eid) {
    throw refuse('missing', 'the new app no longer exists here')
  }
  let app = pair.app
  if (work.reacquire) {
    let current = await work.reacquire(space, app, false)
    space = current.space
    who = current.who
    app = current.app!
  }
  let { change } = said
  if (change) {
    await host.raw.put(
      addressed(change.sha),
      change.bytes,
    )
  }
  let files = change ? { ...source, [change.path]: change.sha } : source
  let wrote = own(Object.keys(files))
  // A release of the copy, in the installer's own space: the components
  // its vocab.json declares planted in its store, its tools listed under
  // its slug, its worker.js uploaded as its own script.
  let out = await released(
    host,
    space,
    app,
    who,
    host.store(space, app),
    {
      preserve: true,
      accepted,
      message,
      files,
      publication: release.source ?? undefined,
    },
  ).catch(async (error) => {
    // The files go straight into the release, with no draft between
    // (T-8452). One that failed before it went live leaves them in a
    // draft, so app_deploy can finish the copy.
    try {
      host.directory.reread()
      let left = await host.directory.appAt(eid)
      if (left && !left.app.version) {
        await copied(
          await making.drafting(host.directory),
          making.call,
          source,
          left,
          who,
          change,
        )
      }
    } catch (e) {
      caught(e, { tool: 'app_install', space: space.slug, app: app.slug })
    }
    throw error
  })
  if (definitions.length) {
    let rows = definitions.map((
      { entity, app_role, app_ability, doc },
    ) => ({
      entity: { eid: entity.eid },
      ...(app_role ? { app_role } : {}),
      ...(app_ability ? { app_ability } : {}),
      ...(doc ? { doc } : {}),
    }))
    await host.store(space, app).consume(
      '/apply',
      async (response) => {
        if (!response.ok) {
          throw new Error(`Copying app roles: ${await response.text()}`)
        }
        await response.body?.cancel()
      },
      {
        method: 'POST',
        body: JSON.stringify(rows),
      },
      { 'x-yak-kernel': '1' },
    )
  }
  return {
    text:
      `installed ${name} v${version} as ${space.slug}/${s}: ${
        appUrl(space, app, site)
      } — ${wrote.length} ${wrote.length == 1 ? 'file' : 'files'}, ${
        kept
          ? 'with everything this browser made there'
          : 'its own store and its own data'
      }, pinned to that version (app_update moves ` +
      'it)' +
      (walled
        ? `. It runs sandboxed, in a browser origin of its own and ` +
          `reaching only its own data: ${UNVETTED(space)}. The space ` +
          "owner's app_set(sandboxed: false) lets it out to run like " +
          "the space's own apps"
        : '') +
      asked.said + out.said +
      (previews ? '. ' + HELD(previews.site) : '') +
      `. What yaks.app says of ${name}: ${
        reputed(
          reputation(
            offer.app,
            await host.directory.uptake(offer.app.eid, offer.space.eid),
            offer.space,
          ),
        ).join('; ')
      }`,
    value: { app: app.slug, url: appUrl(space, app, site), version },
    space,
  }
}
