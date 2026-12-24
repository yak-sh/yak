// Directory vocabulary shared by the directory store and platform tools.
import type { VocabDoc } from '@yaks/vocab'
import { directoryMembership } from '@yaks/member/directory'
import directoryJson from './vocab/directory.vocab.json' with { type: 'json' }
export let directoryDoc: VocabDoc = {
  ...directoryJson as VocabDoc,
  $defs: { ...directoryJson.$defs, ...directoryMembership },
}
