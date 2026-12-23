// Every yaks.app command group has a one-line description, and the server sends
// it in tools/list (`nouns`), so the `yak` page can draw the group beside its
// name. Read in process: the kernel answers a signed-in person's tools/list.
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { connector, kernel, signIn } from './probe.ts'

test('every yaks.app command group has a one-line description the server sends', async () => {
  let k = await kernel()
  let owner = await signIn(k)
  let listed = await connector(k, owner.cookie).call('tools/list') as {
    tools: { name: string }[]
    nouns?: Record<string, string>
  }
  let said = listed.nouns ?? {}
  // A group is the word before the first `_` of a flat tool name, as the CLI
  // reads it (packages/cli/tool.ts pairOf). A single-word command has none.
  let groups = new Set<string>()
  for (let t of listed.tools) {
    let at = t.name.indexOf('_')
    if (at > 0 && at < t.name.length - 1) groups.add(t.name.slice(0, at))
  }
  assertEquals(
    [...groups].filter((g) => !said[g]).sort(),
    [],
    'groups with no line in tools/list nouns',
  )
})
