/**
 * What can be done with an app, declared once for every page that draws one:
 * its tile (./app-tile.ts) and the sidebar's link to it (./side-parts.ts)
 * draw their menus, the tile its own link and errors badge, from
 * `appActions` (@yaks/ux/context-menu).
 *
 * @module
 */
import type { Actions } from '@yaks/ux/context-menu'

/** The id of the dialog showing what broke in the app at `slug`. */
export let fixId = (slug: string) => `fix-${slug}`

/** What the page around an app offers to do with it, each where it is on
 * that page: `at`, the space's address; `manage`, where the app is edited;
 * `editor`, whether its data editor is the viewer's; `rename` and `trash`,
 * the dialogs that rename it and move it to the trash; `visits`, where its
 * visits are counted; `errors`, how many open errors it has. */
export type AppAround = {
  at?: string
  manage?: string | null
  editor?: boolean
  rename?: string | null
  trash?: string | null
  visits?: string | null
  errors?: number
}

/** What can be done with the app `slug`, as `around` offers it: its menu,
 * and its own link and errors badge, are drawn from these. */
export let appActions = (slug: string, around: AppAround): Actions => {
  let at = `${around.at ?? ''}/${slug}`
  let errors = Number(around.errors ?? 0)
  return {
    open: { label: 'Open', href: `${at}/`, tab: false },
    edit: around.manage ? { label: 'Edit', href: around.manage } : undefined,
    data: around.editor
      ? { label: 'Edit data', href: `${at}/_web/data`, tab: false }
      : undefined,
    share: { label: 'Share', share: `${at}/` },
    copy: { label: 'Copy link', link: `${at}/` },
    rename: around.rename
      ? { label: 'Rename', opens: around.rename }
      : undefined,
    visits: around.visits
      ? { label: 'Visits', href: around.visits }
      : undefined,
    errors: errors
      ? {
        label: `See ${errors} ${errors == 1 ? 'error' : 'errors'}`,
        opens: fixId(slug),
      }
      : undefined,
    trash: around.trash
      ? { label: 'Move to trash', opens: around.trash, danger: true }
      : undefined,
  }
}

/** The id of the menu of the app `eid`. */
export let appMenuId = (eid: string) => `app-menu-${eid}`
