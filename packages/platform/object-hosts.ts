/** Object hosts keep the class names and bindings used by the kernel, Site
 * and query Workers. The update policy travels with the owning Worker. */
export let objectHosts = {
  Store: {
    binding: 'STORE',
    entry: 'store-entry.ts',
    update: { mode: 'immediate' },
  },
  Builder: {
    binding: 'BUILDER',
    entry: 'builder-entry.ts',
    update: { mode: 'deferred', max_delay: 1800 },
  },
} as const

export type ObjectHost = keyof typeof objectHosts
