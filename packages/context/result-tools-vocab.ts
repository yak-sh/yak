/** The result tools' arguments and descriptions. */
import type { VocabDoc } from '@yaks/vocab'
import document from './result-tools.vocab.json' with { type: 'json' }
import { jqRegex } from './result.ts'

let tool = document.$defs.result_query
let query = tool.input.query
export let docs: VocabDoc[] = [{
  ...document,
  $defs: {
    ...document.$defs,
    result_query: {
      ...tool,
      input: {
        ...tool.input,
        query: {
          ...query,
          description: query.description.replace('{{jqRegex}}', jqRegex),
        },
      },
    },
  },
} as VocabDoc]
