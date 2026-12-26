// What a person's conversation page keeps on their own host: how their words
// came and whose each conversation is, in the Operator store's own components,
// and the one effect that takes those words in (./effects.ts). Its other
// effects (letters, alerts, handoffs, approvals) are a space's, so a host that
// lists the page owes none of them.
import type { VocabDoc } from '@yaks/vocab'
import { operatorDoc } from '../vocab.ts'

// Other packages' words on a host that lists them beside this one
// (@yaks/platform's and @yaks/tracker's).
let THEIRS = new Set(['operator', 'taken'])

export let docs: VocabDoc[] = [{
  ...operatorDoc,
  $defs: Object.fromEntries(
    Object.entries(operatorDoc.$defs ?? {}).filter(([name, def]) =>
      name == 'operator_arrive' ||
      !THEIRS.has(name) && !(def as { effect?: boolean }).effect
    ),
  ),
}]
