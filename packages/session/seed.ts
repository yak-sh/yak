// The rows a transcript is served from, named by what they are called, so a
// session can ask a model nothing has written down yet.
import type { Bundle } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { edgeEid } from '@yaks/edge'
import { MODEL, PROVIDER, TOOL } from '@yaks/model'
import { toolEid } from '@yaks/tools/result'
import { LOADER } from './deferred.ts'
import { CALLER } from './tool-context.ts'
import type { Tool } from './react.ts'

/** The provider, model and tool rows a transcript is served from, as one
 * idempotent batch with identities derived from each name, and the provider's
 * offering of the model is a `serves` edge. */
export let seed = (
  o: { provider?: string; model?: string; tools?: Tool[] } = {},
): Bundle[] => {
  let provider = o.provider ? identityEid(PROVIDER, [o.provider]) : ''
  let model = o.model ? identityEid(MODEL, [o.model]) : ''
  return [
    ...provider
      ? [{ entity: { eid: provider }, [PROVIDER]: { name: o.provider } }]
      : [],
    ...model ? [{ entity: { eid: model }, [MODEL]: { name: o.model } }] : [],
    ...provider && model
      ? [{
        entity: { eid: edgeEid(provider, 'serves', model) },
        edge: { from: provider, to: model },
        serves: { name: o.model },
      }]
      : [],
    // A turn holding deferred tools is offered the loader beside them
    // (@yaks/session `loading`), and its calls are named by this row too.
    ...[
      ...o.tools ?? [],
      ...o.tools?.some((t) => t.deferred) ? [LOADER] : [],
      ...o.tools?.length ? [CALLER] : [],
    ].map((
      t: Pick<Tool, 'name' | 'title' | 'step' | 'description' | 'readOnly'>,
    ) => ({
      entity: { eid: toolEid(t.name) },
      [TOOL]: {
        name: t.name,
        ...t.title ? { title: t.title } : {},
        ...t.step ? { step: t.step } : {},
        ...t.readOnly ? { readOnly: true } : {},
        description: t.description,
      },
    })),
  ]
}
