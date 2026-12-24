import type { Bundle } from '@yaks/graph'
import { reserved } from '@yaks/graph/bundle'
import { syncOf, type Vocab } from '@yaks/vocab'

/** The bundles a transport may send. A `sync: none` component belongs to
 * this node alone; identities, pipeline metadata and every other component
 * retain their values, including server-owned stamps and deletion markers.
 * This projection never changes the graph's stored or applied bundles, and a
 * bundle it takes nothing from is sent as it is: many sockets' frames can wait
 * holding the same rows. */
export let published = (vocab: Vocab, bundles: Bundle[]): Bundle[] =>
  bundles.map((b) => {
    let withheld = Object.keys(b).filter((name) =>
      !reserved(name) && syncOf(vocab, name) == 'none'
    )
    if (!withheld.length) return b
    let out = { ...b }
    for (let name of withheld) delete out[name]
    return out
  })
