/**
 * The rows a query answers in a page's graph, read live with hooks alone: a
 * domain component asks for the rows it draws, and draws again as they
 * change.
 *
 * @module
 */

import { useStore } from '@yaks/ui/store'
import { useCallback, useEffect, useMemo } from 'react'
import type { Bundle } from '@yaks/graph'
import type { Front } from './host.ts'

/** Read matching bundles live from a page graph or the app's store client.
 * The hook owns the subscription for as long as the component needs it. */
export let useRows = (front: Pick<Front, 'watch'>, query: string): Bundle[] => {
  let watch = useMemo(() => front.watch(query), [front, query])
  useEffect(() => () => watch.close?.(), [watch])
  return useWatch(watch)
}

/** Read a watch already held by the host without taking over its lifetime. */
export let useWatch = <T>(watch: {
  readonly value: T
  subscribe: (changed: () => void) => () => void
}): T => {
  let subscribe = useCallback(
    (wake: () => void) => watch.subscribe(wake),
    [watch],
  )
  return useStore(subscribe, () => watch.value)
}

/** Read an observable snapshot and subscribe while the component is mounted. */
export let useObserved = <T>(source: {
  peek: () => T
  subscribe: (changed: () => void) => () => void
}): T => {
  let subscribe = useCallback(
    (changed: () => void) => source.subscribe(changed),
    [source],
  )
  return useStore(subscribe, () => source.peek())
}

/** Bind an entity's buttons or inputs to optimistic edits. Read `issue`
 * beside the value so a refusal remains visible after the rollback. */
export let useStoreEdit = (
  app: {
    apply: (bundle: Bundle) => Promise<unknown>
    issue: (eid: string) => string | undefined
    prepareEdits?: () => unknown
    outbox: { onPending: (changed: () => void) => () => void }
  },
  eid: string,
): {
  issue: string | undefined
  apply: (components: Omit<Bundle, 'entity'>) => Promise<unknown>
} => {
  useEffect(() => {
    void app.prepareEdits?.()
  }, [app])
  let issue = useStore(app.outbox.onPending, () => app.issue(eid))
  return {
    issue,
    apply: (components: Omit<Bundle, 'entity'>) =>
      app.apply({ ...components, entity: { eid } }),
  }
}
