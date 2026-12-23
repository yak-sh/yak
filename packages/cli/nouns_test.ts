// Every command group a box can show has a one-line description, declared
// under `nouns` in the vocabulary document of the package that declares it. A
// group with none fails here, rather than drawing its verbs on the `yak` page.
// A group is the noun a tool is typed under: its `noun` when it declares both
// words, else the word before the first `_` in its name, as pairOf reads it.
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'

let packages = new URL('../', import.meta.url)

// The vocabulary documents under `dir`, nested packages' included.
let vocabFiles = async (dir: URL): Promise<URL[]> => {
  let found: URL[] = []
  for await (let entry of Deno.readDir(dir)) {
    if (entry.name == 'node_modules' || entry.name == 'fixtures') continue
    if (entry.isDirectory) {
      found.push(...await vocabFiles(new URL(`${entry.name}/`, dir)))
    } else if (
      entry.name == 'vocab.json' || entry.name.endsWith('.vocab.json')
    ) {
      found.push(new URL(entry.name, dir))
    }
  }
  return found
}

// The noun a tool is typed under, as the command line reads it.
let nounOf = (t: { name: string; noun?: string; verb?: string }) => {
  if (t.noun && t.verb) return t.noun
  if (t.noun || t.verb) return undefined
  let at = t.name.indexOf('_')
  return at > 0 && at < t.name.length - 1 ? t.name.slice(0, at) : undefined
}

// The command files a box's CLI declares its groups in.
let cliFiles = [
  'cli/main.ts',
  'cli/git-credential.ts',
  'cli/unit_failure.ts',
  'admin/cli.ts',
  'connections/cli.ts',
  'platform/cli.ts',
  'trial/cli.ts',
  'harness/cli.ts',
  // The yaks.app server's tools, typed under the groups its vocabulary describes.
  '../workers/yak/tools.ts',
  '../workers/yak/friends.ts',
  '../workers/yak/managed-browser-tools.ts',
  '../workers/yak/attach-tools.ts',
  '../workers/yak/merge-tools.ts',
  '../workers/yak/gmail-mailbox.ts',
  '../workers/yak/published.ts',
  '../workers/yak/operator-tools.ts',
  '../workers/yak/operator-channels.ts',
  '../workers/yak/operator-handoff.ts',
  '../workers/yak/library-tools.ts',
  '../workers/yak/connection-tools.ts',
  '../workers/yak/connected-mcp.ts',
  '../workers/yak/numbers.ts',
  '../workers/yak/places.ts',
  '../workers/yak/search-console.ts',
  '../workers/yak/result-tools.ts',
  'platform/app-role-tools.ts',
  'extension/tools.ts',
  'domains/attach.ts',
]

test('every command group has a one-line description', async () => {
  let groups = new Set<string>()
  let described = new Set<string>()
  type Doc = {
    $defs?: Record<string, { tool?: boolean; noun?: string; verb?: string }>
    nouns?: Record<string, string>
  }
  for (let file of await vocabFiles(packages)) {
    let doc = JSON.parse(await Deno.readTextFile(file)) as Doc
    for (let [name, def] of Object.entries(doc.$defs ?? {})) {
      if (!def.tool) continue
      let noun = nounOf({ name, ...def })
      if (noun) groups.add(noun)
    }
    for (let noun of Object.keys(doc.nouns ?? {})) described.add(noun)
  }
  for (let file of cliFiles) {
    let source = await Deno.readTextFile(new URL(file, packages)).catch(() =>
      ''
    )
    for (let m of source.matchAll(/noun: '([a-z][a-z0-9-]*)'/g)) {
      groups.add(m[1])
    }
    for (let m of source.matchAll(/name: '([a-z][a-z0-9-]*_[a-z0-9_-]+)'/g)) {
      let noun = nounOf({ name: m[1] })
      if (noun) groups.add(noun)
    }
  }
  assertEquals([...groups].filter((g) => !described.has(g)).sort(), [])
})
