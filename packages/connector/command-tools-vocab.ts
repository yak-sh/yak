// The fixed declarations of commands and command, contributed by yak/commands.
import type { VocabDoc } from '@yaks/vocab'
import words from './vocab/command-tools.vocab.json' with { type: 'json' }

export let docs: VocabDoc[] = [words as VocabDoc]
