import { equal, test } from '@yaks/testing'
import type { Graph } from '@yaks/graph'
import { contextTools } from '@yaks/session'
import { TOOLS } from './tools.js'

test('the mod declares the context tools yak declares, word for word', () => {
  equal(
    TOOLS,
    contextTools({} as Graph).map(({ name, description, parameters }) => ({
      name,
      description,
      inputSchema: parameters,
    })),
  )
})
