// The `@yaks/directory/vocab` facet: the delivery a trash mark owes, and by name
// the words of the store that keeps the directory and the edge purges and
// seat notices it owes.
import type { VocabDoc } from '@yaks/vocab'
import { docs as directory } from './directory-vocab.ts'
import { docs as pages } from './pages-vocab.ts'
import seatsJson from './vocab/seats.vocab.json' with { type: 'json' }
import trashJson from './vocab/trash.vocab.json' with { type: 'json' }

/** Every document this package declares to whoever lists it. */
export let docs: VocabDoc[] = [trashJson as VocabDoc]

/** The words of the store that keeps the directory, taken by name: `member`,
 * `email`, `home` and others are other packages' words anywhere else. */
export let named: VocabDoc[] = [
  ...directory,
  ...pages,
  seatsJson as VocabDoc,
]

/** Every word here, as the directory's config names them. */
export let words: string[] = [...docs, ...named]
  .flatMap((d) => Object.keys(d.$defs ?? {}))
