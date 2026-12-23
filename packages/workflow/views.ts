// The `@yaks/workflow/views` facet: a workflow's page (./inspect.ts), loaded
// only by an interface that draws it; the tab a workflow opens on; and the
// page the sidebar offers, every workflow.
import type { Item } from '@yaks/dashboard/places'
// @ts-types="@yaks/ui/lucide"
import Workflow from 'lucide/dist/esm/icons/workflow.mjs'
import type { View } from '@yaks/inspect'

/** A workflow's page, as the inspector draws it. */
export let inspectViews = (): Promise<View[]> =>
  import('./inspect.ts').then((m) => m.inspectViews)

/** The tab a workflow wears, so it opens on its map and cases. */
export let tabs = [{ view: 'Workflow', icon: 'workflow' }]

/** The page the sidebar offers: every workflow, newest first. */
export let places: Item[] = [
  {
    href: '/?page=workflows',
    label: 'Workflows',
    icon: Workflow,
    page: { query: '.workflow * .order=-created.at' },
  },
]
