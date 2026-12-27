import { compose } from '@yaks/workerd/compose'
import { restoreHold } from '@yaks/directory/object-backup'
import { Builder as builder } from './facets/builder-worker.ts'
import { scriptClasses } from './facets/script-worker.ts'

export let { Builder, ScriptOutbound, ScriptTail, ScriptBrowser } = compose({
  plugins: ['Builder'],
}, {
  Builder: {
    classes: { Builder: builder, ...scriptClasses() },
    hold: restoreHold,
    entry: async () => (await import('./defects-runtime.ts')).entry,
  },
}).classes
