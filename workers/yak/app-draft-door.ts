import type { Bundle } from '@yaks/graph'
import type { App, Space } from '@yaks/platform/directory-types'
import { memberRelease } from '@yaks/platform/draft-choice'
import { within } from '@yaks/platform/preview'
import { caught } from '@yaks/workerd/defects'
import { noted } from './unseen.ts'
import type { DraftAction } from '@yaks/operator/app-canvas'
import { issued, unbranched } from './preview.ts'
import { type Ctx, inAppCode } from './tool.ts'
import { refuse } from '@yaks/tools/arguments'
import { discardOpen } from '@yaks/platform/app-files-tool'
import { call } from './tools.ts'
import { openDraft } from '@yaks/platform/written'

// The app by its id, or by its slug in `space`.
let draftIn = async (
  ctx: Ctx,
  app: string,
  draft: string,
  space?: string | null,
) => {
  let slug = space || (await ctx.dir.appAt(app))?.space.slug
  if (!slug) throw refuse('missing', 'The requested app is unavailable.')
  let found = await inAppCode(ctx, { space: slug, app }, true)
  return { ...found, of: await openDraft(ctx.dir, found.app, draft) }
}

/** The person's own link to a draft, opened at `path` within the app, as
 * the page they were on (@yaks/platform/routes `draftPreview`). */
export let previewDraft = async (ctx: Ctx, q: URLSearchParams) => {
  let { space, app, of } = await draftIn(
    ctx,
    q.get('app') ?? '',
    q.get('draft') ?? '',
    q.get('space'),
  )
  let link = await issued(ctx, space, app, of.eid)
  return new Response(null, {
    status: 303,
    headers: {
      location: link.at + (within(q.get('path')) ?? ''),
      'cache-control': 'private, no-store',
    },
  })
}

export let releaseDraft = (
  ctx: Ctx,
  request: Request,
  { space, app }: { space: Space; app: App },
  draft: string | null,
  message?: string,
) =>
  memberRelease(
    draft,
    () =>
      call({ ...ctx, memberRequest: request }, 'app_deploy', {
        space: space.slug,
        app: app.eid,
        draft: draft ?? undefined,
        message,
      }),
    async () => (await ctx.dir.appAt(app.eid))?.app.version,
    (failure) =>
      noted({ ...failure, mirror: false }, {
        env: ctx.env,
        space,
        app,
        request,
        entrypoint: 'draft release',
      }).catch((e) =>
        caught(e, { request: 'report draft release', app: app.slug })
      ),
  )

export let actOnDraft = async (ctx: Ctx, bundle: Bundle, request: Request) => {
  let { app, draft, act, message } = bundle.appDraftAct as Partial<DraftAction>
  if (
    typeof app != 'string' || typeof draft != 'string' ||
    !app || !draft || (act != 'release' && act != 'discard')
  ) {
    throw refuse('arguments', 'Choose an open draft to release or discard.')
  }
  let found = await draftIn(ctx, app, draft)
  let said: string
  if (act == 'discard') {
    await discardOpen(
      {
        directory: ctx.dir,
        unbranched: (space, app, draft) =>
          unbranched(ctx.env, space, app, draft),
      },
      found.space,
      found.app,
      found.who,
      found.of,
    )
    said = 'Draft discarded.'
  } else {
    let version = await releaseDraft(
      ctx,
      request,
      found,
      draft,
      message ?? found.of.message ?? undefined,
    )
    said = `Released v${version}.`
  }
  return [{ entity: bundle.entity, appDraftActed: { said } }]
}
