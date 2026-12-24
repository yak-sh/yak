// The `turn` keyword alone, for a vocabulary loaded where no graph is.
import type { Keywords } from '@yaks/vocab'

/** The keyword a property declares: `"turn": "talk.villager"` on a property
 * that is also `"stamped": true`. */
export let turnKeywords: Keywords = {
  uri: 'https://yak.sh/vocab/turn',
  prop: ['turn'],
  doc: {
    $defs: {
      turn: {
        type: 'string',
        description:
          'A component.property of the transcript a model\'s turn ran in, which the store copies here when that turn writes the component. Any other write of the component clears it. The property is also "stamped": true.',
      },
    },
  },
}
