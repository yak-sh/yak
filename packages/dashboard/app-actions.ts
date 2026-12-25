/**
 * What can be done with an app, declared once for every page that draws one:
 * its tile (./app-tile.ts) and the sidebar's link to it (./side-parts.ts)
 * draw their menus and the tile its own link from
 * `appActions` (@yaks/ux/context-menu).
 *
 * @module
 */
import type { Actions } from '@yaks/ux/context-menu'

/** What the page around an app offers to do with it, each where it is on
 * that page: `at`, the space's address; `manage`, where the app is edited;
 * `editor`, whether its data editor is the viewer's; `rename` and `trash`,
 * the dialogs that rename it and move it to the trash; `visits`, where its
 * visits are counted. */
export type AppAround = {
  at?: string
  manage?: string | null
  editor?: boolean
  rename?: string | null
  chat?: string | null
  trash?: string | null
  visits?: string | null
}

/** The actions for the app’s link and menu in the current page. */
export let appActions = (slug: string, around: AppAround): Actions => {
  let at = `${around.at ?? ''}/${slug}`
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
    chat: around.chat
      ? { label: 'Operator chat', opens: around.chat }
      : undefined,
    visits: around.visits
      ? { label: 'Visits', href: around.visits }
      : undefined,
    trash: around.trash
      ? { label: 'Move to trash', opens: around.trash, danger: true }
      : undefined,
  }
}

/** The id of the menu of the app `eid`. */
export let appMenuId = (eid: string) => `app-menu-${eid}`
