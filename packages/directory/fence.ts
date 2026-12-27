// The directory's serving fence.
export * from '@yaks/store/fencing'

/** The requests that fence a directory write from the start: `$own` mints a
 * person's space and seat whenever it is asked (./directory-graph.ts), and a
 * transfer moves who may do what. */
export let DECIDES: readonly string[] = [
  '$own',
  '$appTransfer',
  '$domainTransfer',
]
