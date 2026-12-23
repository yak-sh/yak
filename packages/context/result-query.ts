import type { Graph } from '@yaks/graph'
import { readResult } from './kept-result.ts'
import { jqOver } from './result.ts'
import { refuse } from '@yaks/tools/arguments'

/** A jq filter over a kept result (@yaks/context/result `jqOver`). */
export let queryResult = async (
  g: Graph,
  id: string,
  query: string,
  person: string,
): Promise<{ values: unknown[] }> => {
  let value = await readResult(g, id, person)
  try {
    return { values: jqOver(query, value) }
  } catch (error) {
    throw refuse('arguments', (error as Error).message)
  }
}
