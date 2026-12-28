// The `@yaks/persona/views` facet: the desk where personas and skills are
// written, the body of a persona's or a skill's Full page, loaded only by an
// interface that draws them (./inspect.ts); the tab a persona or a skill opens
// on; and the page the sidebar offers, Context, every persona and skill on the
// desk.
import type { Line, Makes } from '@yaks/ui/SideNav'
import type { View } from '@yaks/inspect'
// @ts-types="@yaks/ui/lucide"
import NotebookPen from 'lucide/dist/esm/icons/notebook-pen.mjs'

/** The desk, the workshop and the bodies, as the inspector draws them. */
export let inspectViews = (): Promise<View[]> =>
  import('./inspect.ts').then((m) => m.inspectViews)

/** The tab a persona or a skill wears first, so it opens at the desk. */
export let tabs = [{ view: 'Context', icon: 'notebook-pen' }]

/** What a list of them offers to make, beside the page's own. */
export let makes: Makes[] = [{ kind: 'skill' }]

/** The page the sidebar offers: every persona and skill, and the field that
 * finds one. */
export let places: Line[] = [
  {
    href: '/context',
    label: 'Context',
    icon: NotebookPen,
    needs: ['persona'],
    page: {
      view: 'Context.Page',
      search: 'Context.Search',
      makes: { kind: 'persona' },
    },
  },
]

/** The glyph it wears there. */
export let icons = { 'notebook-pen': NotebookPen }
