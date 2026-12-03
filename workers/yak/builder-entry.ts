import { compose } from '@yaks/workerd/compose'
import { Builder as builder } from './facets/builder-worker.ts'
import { scriptClasses } from './facets/script-worker.ts'

export let { Builder, ScriptOutbound, ScriptTail, ScriptBrowser } = compose({
  plugins: ['Builder'],
}, {
  Builder: {
    classes: { Builder: builder, ...scriptClasses() },
    entry: async () => (await import('./defects-runtime.ts')).entry,
  },
}).classes
