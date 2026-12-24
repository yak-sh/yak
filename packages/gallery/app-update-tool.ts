import {
  copied,
  copyMessage,
  fits,
  heldBack,
  offered,
  offeredWords,
  releaseAt,
  UNVETTED,
  vetting,
} from './app-copies.ts'
import { released } from '@yaks/platform/app-release'
import { type Answer } from '@yaks/platform/app-tools'
import type { Publishing } from './tools.ts'
import { vouched } from '@yaks/platform/caller'
import { sandboxed } from '@yaks/platform/installs'
import { next, reloads } from './copy-rules.ts'
import { type Reach } from '@yaks/platform/tool-reach'
import { type Comp } from '@yaks/graph'
import { refuse } from '@yaks/tools/arguments'
import { commandRef, refusalWords } from '@yaks/tools/errors'

/** Move an installed copy to a newer release of the app it came from. */
export let updated = async (
  reach: Reach,
  work: Publishing,
  args: Comp,
): Promise<Answer> => {
  let { making } = work
  if (args.skill != null) return await work.gallery.skills.updated(args)
  let host = await making.release()
  let { space, app, who, store } = await reach.app(args, true)
  if (!app.installed) {
    throw refuse(
      'conflict',
      refusalWords(
        `${space.slug}/${app.slug} was not installed from anywhere — it is `,
        'their own app, and ',
        commandRef('app_deploy'),
        ' releases what you write in it',
      ),
    )
  }
  let from = app.installed.of
    ? await host.directory.appAt(app.installed.of)
    : null
  // What the copy moves to is what its publisher offers. An owner of the
  // app it came from holds its code anyway, so for them a copy of one no
  // longer published follows the version it serves: how the gallery's
  // copy in a space of ours keeps taking a private app's releases (T-76).
  let to = from?.app.published?.version ??
    (from && from.app.version &&
        (await host.directory.owners(from.space)).includes(work.person)
      ? from.app.version
      : null)
  if (!from || !to) {
    throw refuse(
      'missing',
      `the app ${space.slug}/${app.slug} came from is no longer ` +
        'published — this copy keeps working, data and all, and there is ' +
        'nothing to update it to',
    )
  }
  let named = from.app.published?.name ??
    `${from.space.slug}/${from.app.slug}`
  let was = app.installed.version
  if (to == was && app.version) {
    return {
      text:
        `${space.slug}/${app.slug} is already at v${to} of ${named} — nothing to update`,
      space,
    }
  }
  // The publisher's words against this store's own, before a byte of code
  // moves: a vocabulary that only grew lands through the store's own
  // additive graft, and one that conflicts is refused here with the
  // sentence a deploy gives (T-32728), leaving the copy as it was.
  // A copy out of the sandbox takes only a release its space vets
  // (T-1857): an unvetted newer one waits, and the answer says so.
  let theirs = await host.directory.deploys(from.app)
  let walled = sandboxed(app)
  let ok = walled
    ? () => true
    : await vetting(host.directory, space, from, theirs)
  let take = next(theirs, was, to, walled, ok)
  let waits = take == to ? '' : `v${to} of ${named} waits: ` +
    `${UNVETTED(space)}, and ${space.slug}/${app.slug} runs out of the ` +
    'sandbox. It moves once a review passes, or once the space ' +
    "owner's app_set(sandboxed: true) walls it off"
  if (waits) await heldBack(host, space, app, named, to, take ?? was)
  if (take == null) {
    return { text: `${waits}; it stays at v${was}`, space }
  }
  to = take
  let message = await copyMessage(
    host.directory,
    making.imported,
    from.app,
    theirs,
    app.version ? was : to - 1,
    to,
    args.message,
  )
  let taking = releaseAt(theirs, to)
  let source = await offered(host, taking)
  let said = await offeredWords(host.raw, source)
  let accepted = Object.keys(
    host.words.appDoc(said.source ?? {}, said.file).$defs ?? {},
  )
  if (said.source != null) {
    await fits(host, space, app, store, said.source, said.file, accepted)
  }
  let reload = reloads(theirs, was, to)
  let { wrote, gone, draft } = await copied(
    await making.drafting(host.directory),
    making.call,
    source,
    { space, app },
    who,
    said.change,
  )
  // The asks for what the new version uses that the copy did not, before
  // the release, which binds what the copy is connected to.
  let asked = await making.carried(space, app, from.app.eid)
  if (asked.asks.length) {
    await host.directory.stamp({ entities: asked.asks }, vouched(who))
  }
  let out = await released(
    host,
    space,
    app,
    who,
    store,
    // What the copy gained is what the publisher's releases it crossed
    // said they changed.
    {
      reload,
      preserve: true,
      accepted,
      message,
      draft,
      publication: taking.source ?? undefined,
    },
  )
  await host.directory.apply({
    entities: [{ entity: { eid: app.eid }, installed: { version: to } }],
  }, vouched(who))
  return {
    text:
      `updated ${space.slug}/${app.slug} from v${was} to v${to} of ${named}: ${wrote.length} ${
        wrote.length == 1 ? 'file' : 'files'
      }${
        gone.length ? `, ${gone.length} removed` : ''
      } — everything it had saved is still there` + asked.said + out.said +
      (waits ? `. ${waits}` : ''),
    space,
  }
}
