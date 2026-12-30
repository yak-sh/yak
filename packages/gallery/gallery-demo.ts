import type { Directory } from '@yaks/directory/directory'
import type { App, Space } from '@yaks/platform/directory-types'
import { DEMO_STORE, demoSpace } from '@yaks/platform/names'
import { ours } from './gallery-review.ts'
import { copyOf } from './install-page.ts'

/** A connector tool run by name, as the caller in `ctx`. */
export type Run<C> = (
  ctx: C,
  name: string,
  args: Record<string, unknown>,
) => Promise<{ value?: Record<string, unknown> }>

/** Install code into the demo space, private and published, so each stranger
 * there reads its sample and writes in a store of their own
 * (@yaks/visits/visits); the source store is never read. */
export let demonstrate = async <C extends { dir: Directory }>(
  ctx: C,
  space: Space,
  app: App,
  run: Run<C>,
): Promise<void> => {
  // An app of the demo space's own is its own demo: it keeps a sample already.
  if (demoSpace(space)) return
  if (app.access != 'private' || !await ours(ctx.dir, space)) return
  let demo = await ctx.dir.answering(DEMO_STORE)
  if (!demo) throw new Error('the gallery demo space is missing')
  let copy = copyOf(await ctx.dir.apps(demo), app)
  if (!copy) {
    let installed = await run(ctx, 'app_install', {
      space: demo.slug,
      name: app.published!.name,
    })
    copy = await ctx.dir.app(demo, String(installed.value!.app)) ?? undefined
  }
  if (!copy) throw new Error('the gallery copy is missing after installation')
  let changed = !copy.version ||
    copy.installed!.version != app.published!.version
  if (changed) {
    await run(ctx, 'app_update', { space: demo.slug, app: copy.slug })
  }
  // A sample is made at publish, so a copy made private is published again.
  let closed = copy.access != 'private'
  if (closed) {
    await run(ctx, 'app_set', {
      space: demo.slug,
      app: copy.slug,
      access: 'private',
    })
  }
  if (
    !copy.published || changed || closed ||
    copy.published.version != copy.version
  ) {
    await run(ctx, 'app_publish', {
      space: demo.slug,
      app: copy.slug,
      name: copy.published?.name ?? `${app.published!.name.slice(0, 58)}-demo`,
      ...(app.published!.about ? { about: app.published!.about } : {}),
    })
  }
}
