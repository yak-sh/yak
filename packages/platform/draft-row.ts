import { derivedEid } from '@yaks/graph/identity'
import { commandRef, type RefusalText, refusalWords } from '@yaks/tools/errors'

/** An open draft, including a legacy draft still named by the app row. */
export type AppDraft = {
  eid: string
  base: number | null
  commit?: string | null
  message?: string | null
  by: string | null
  via: string | null
  at: string | null
  /** When its preview was first requested, and the branch that preview uses. */
  previewed: string | null
  branch: number | null
  legacy?: true
  /** The live version went out after it was last worked in (written.ts
   * `marked`): an option a release did not take, or work a release overtook.
   * It stays open, and only a call that names it works in it. Read, never
   * stored. */
  behind?: true
}

/** A release takes the draft and leaves a way back to its preview rows in
 * the same transaction. A later count or merge can then fail independently. */
export let previewRows = (
  app: string,
  draft: Pick<AppDraft, 'eid' | 'by' | 'branch'>,
  version: number,
  at: string,
): {
  entity: {
    eid: string
  }
  draft_rows: {
    app: string
    draft: string
    branch: number | null
    version: number
    by: string | null
    at: string
  }
} => ({
  entity: { eid: previewRowsId(app, draft.eid) },
  draft_rows: {
    app,
    draft: draft.eid,
    branch: draft.branch,
    version,
    by: draft.by,
    at,
  },
})

export let previewRowsId = (app: string, draft: string): string =>
  derivedEid(`draft_rows|${app}|${draft}`)

/** Keep a draft named by older app rows until it has a row of its own. */
export let withLegacy = (
  app: { draft?: string | null; version: number | null },
  rows: AppDraft[],
): AppDraft[] =>
  app.draft && !rows.some((d) => d.eid == app.draft)
    ? [...rows, {
      eid: app.draft,
      base: app.version,
      by: null,
      via: null,
      at: null,
      previewed: null,
      branch: null,
      legacy: true,
    }]
    : rows

export let restoreDrafts = (
  space: string,
  app: { slug: string; eid: string; version: number | null },
  ids: string[],
): RefusalText =>
  refusalWords(
    `${space}/${app.slug} is in the trash${
      app.version ? '' : ' and has no live version'
    }. It still has open drafts ${ids.join(', ')}. ` +
      'An editor can restore it with this call.\n',
    commandRef('app_restore', { space, app: app.eid }),
  )
