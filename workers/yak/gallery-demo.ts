import { type Directory } from './directory.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Args, Ctx, Out } from './tool.ts'

import { DEMO } from '@yaks/platform/gallery-listings'
export { DEMO }

export let ours = async (dir: Directory, space: Space) => {
  let meta = await dir.platform()
  if (!meta) return false
  let staff = new Set(await dir.owners(meta))
  return (await dir.owners(space)).some((person) => staff.has(person))
}

export let copyOf = (apps: App[], source: App) =>
  apps.find((app) => !app.trashed && app.installed?.of == source.eid)

/** Install code into the demo space, private and published, so each stranger
 * there reads its sample and writes in a store of their own
 * (@yaks/platform/visits); the source store is never read. */
export let demonstrate = async (
  ctx: Ctx,
  space: Space,
  app: App,
  run: (ctx: Ctx, name: string, args: Args) => Promise<Out>,
) => {
  // An app of the demo space's own is its own demo: it keeps a sample already.
  if (space.slug == DEMO) return
  if (app.access != 'private' || !await ours(ctx.dir, space)) return
  let demo = await ctx.dir.space(DEMO)
  if (!demo) throw new Error('the gallery demo space is missing')
  let copy = copyOf(await ctx.dir.apps(demo), app)
  if (!copy) {
    let installed = await run(ctx, 'app_install', {
      space: DEMO,
      name: app.published!.name,
    })
    copy = await ctx.dir.app(demo, String(installed.value!.app)) ?? undefined
  }
  if (!copy) throw new Error('the gallery copy is missing after installation')
  let changed = !copy.version ||
    copy.installed!.version != app.published!.version
  if (changed) {
    await run(ctx, 'app_update', { space: DEMO, app: copy.slug })
  }
  // A sample is made at publish, so a copy made private is published again.
  let closed = copy.access != 'private'
  if (closed) {
    await run(ctx, 'app_set', {
      space: DEMO,
      app: copy.slug,
      access: 'private',
    })
  }
  if (
    !copy.published || changed || closed ||
    copy.published.version != copy.version
  ) {
    await run(ctx, 'app_publish', {
      space: DEMO,
      app: copy.slug,
      name: copy.published?.name ?? `${app.published!.name.slice(0, 58)}-demo`,
      ...(app.published!.about ? { about: app.published!.about } : {}),
    })
  }
}
