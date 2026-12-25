// What a member does with an open draft from a page: open its preview, release
// it or discard it.
import type { Bundle } from '@yaks/graph'
import type { App, Space } from '@yaks/platform/directory-types'
import { type DraftAction, memberRelease } from './draft-choice.ts'
import { within } from './preview.ts'
import { caught } from '@yaks/workerd/defects'
import type { Directory } from '@yaks/directory/directory'
import type { Who } from '@yaks/platform/caller'
import { refuse } from '@yaks/tools/arguments'
import { discardOpen } from './app-files-tool.ts'
import { openDraft } from './written.ts'

/** What a host lends the acts on a draft, as the member acting. */
export type DraftActing = {
  readonly directory: Directory
  /** the app, where this member may write its source */
  admitted: (space: string, app: string) => Promise<
    { space: Space; app: App; who: Who }
  >
  /** this member's own link to a draft */
  issued: (space: Space, app: App, draft: string) => Promise<{ at: string }>
  unbranched: Parameters<typeof discardOpen>[0]['unbranched']
  /** app_deploy, as this member */
  deploy: (
    args: { space: string; app: string; draft?: string; message?: string },
  ) => ReturnType<Parameters<typeof memberRelease>[1]>
  /** report a release that failed as the app's own error */
  noted: (
    space: Space,
    app: App,
    failure: Parameters<Parameters<typeof memberRelease>[3]>[0],
  ) => Promise<unknown>
}

// The app by its id, or by its slug in `space`.
let draftIn = async (
  host: DraftActing,
  app: string,
  draft: string,
  space?: string | null,
) => {
  let slug = space || (await host.directory.appAt(app))?.space.slug
  if (!slug) throw refuse('missing', 'The requested app is unavailable.')
  let found = await host.admitted(slug, app)
  return { ...found, of: await openDraft(host.directory, found.app, draft) }
}

/** The person's own link to a draft, opened at `path` within the app, as
 * the page they were on (@yaks/platform/routes `draftPreview`). */
export let previewDraft = async (
  host: DraftActing,
  q: URLSearchParams,
): Promise<Response> => {
  let { space, app, of } = await draftIn(
    host,
    q.get('app') ?? '',
    q.get('draft') ?? '',
    q.get('space'),
  )
  let link = await host.issued(space, app, of.eid)
  return new Response(null, {
    status: 303,
    headers: {
      location: link.at + (within(q.get('path')) ?? ''),
      'cache-control': 'private, no-store',
    },
  })
}

export let releaseDraft = (
  host: DraftActing,
  { space, app }: { space: Space; app: App },
  draft: string | null,
  message?: string,
): Promise<number> =>
  memberRelease(
    draft,
    () =>
      host.deploy({
        space: space.slug,
        app: app.eid,
        draft: draft ?? undefined,
        message,
      }),
    async () => (await host.directory.appAt(app.eid))?.app.version,
    async (failure) => {
      await host.noted(space, app, failure).catch((e) =>
        caught(e, { request: 'report draft release', app: app.slug })
      )
    },
  )

export let actOnDraft = async (
  host: DraftActing,
  bundle: Bundle,
): Promise<Bundle[]> => {
  let { app, draft, act, message } = bundle.appDraftAct as Partial<DraftAction>
  if (
    typeof app != 'string' || typeof draft != 'string' ||
    !app || !draft || (act != 'release' && act != 'discard')
  ) {
    throw refuse('arguments', 'Choose an open draft to release or discard.')
  }
  let found = await draftIn(host, app, draft)
  let said: string
  if (act == 'discard') {
    await discardOpen(
      host,
      found.space,
      found.app,
      found.who,
      found.of,
    )
    said = 'Draft discarded.'
  } else {
    let version = await releaseDraft(
      host,
      found,
      draft,
      message ?? found.of.message ?? undefined,
    )
    said = `Released v${version}.`
  }
  return [{ entity: bundle.entity, appDraftActed: { said } }]
}
