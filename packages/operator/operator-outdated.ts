// A space's Operator can stay on the code before a deploy for half an hour,
// and refuses a tool or an argument the deploy added as its caller's mistake.
// Upload times cannot tell the two apart: the Operator's Worker is uploaded
// only when its own bundle changes, and before the kernel, so a current one
// looks older too. What the caller's own code declares can.
import type { Comp } from '@yaks/graph'
import { validateToolInput } from '@yaks/vocab/tools'
import { helperAsked } from './operator-helpers.ts'
import { shared } from './operator-work.ts'

// The words deployed Operators refuse in, each before the tool runs.
let ARGUMENTS = /^Invalid tool arguments: /
let MISSING = /^no Operator work tool /

let takes = (name: string, args: Comp): boolean => {
  let tool = shared().find((d) => d.name == name)
  if (!tool) return false
  try {
    validateToolInput(tool, args)
    return true
  } catch {
    return false
  }
}

/**
 * Whether an Operator refused `name` with `args` in `words` only because its
 * code is older than this: it lacks a tool this code declares, or refuses
 * arguments this code's declaration takes. The tool never ran, so the call can
 * be sent again.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let words = 'Invalid tool arguments: chat: not one of from, task'
 * equal(outdated('session_spawn', { task: 'T-1', chat: 'T-2' }, words), true)
 * equal(outdated('session_spawn', { task: 'T-1', chta: 'T-2' }, words), false)
 * equal(outdated('task_new', {}, 'no Operator work tool task_new'), true)
 * equal(outdated('task_new', { title: 'Tea' }, 'That task is missing.'), false)
 * ```
 */
export let outdated = (name: string, args: Comp, words: string): boolean => {
  if (MISSING.test(words)) {
    return name == 'helper_spawn' || name == 'graph_apply' ||
      shared().some((d) => d.name == name)
  }
  if (!ARGUMENTS.test(words)) return false
  if (name != 'helper_spawn') return takes(name, args)
  try {
    return takes('session_spawn', helperAsked(args))
  } catch {
    return false
  }
}
