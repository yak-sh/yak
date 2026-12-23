import type { VocabDoc } from '@yaks/vocab'
import mailbox from './vocab/gmail-mailbox-tool.vocab.json' with {
  type: 'json',
}

/** The tool choosing which Gmail account is a space's mailbox. */
export let docs: VocabDoc[] = [mailbox as VocabDoc]
