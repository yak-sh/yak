// Every vocab.json the guide teaches loads as an app's store loads it
// (@yaks/store/store-words), over the two packages' words every store has: what
// a manifest declares does not depend on the rest of a store's words, past the
// names it may not take, which are checked over the Worker's own. Each example
// is found when the file loads, so a case times only its own loading.
import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { docs as docDocs } from '@yaks/doc/vocab'
import { docs as kernelDocs } from '@yaks/kernel/vocab'
import { EXAMPLE } from '@yaks/store/manifest'
import { storesOf } from '@yaks/store/store-words'
import { parseTools } from '@yaks/tools/declared'
import type { VocabDoc } from '@yaks/vocab'
import { PAGES } from './guide.ts'
import { reserved, unsaid } from '../../workers/yak/vocab.ts'

let { appVocab } = storesOf({
  stacks: {
    app: { plugins: ['@yaks/kernel', '@yaks/doc'] },
    directory: { plugins: [] },
    git: { plugins: [] },
  },
  facets: {
    '@yaks/kernel': { docs: kernelDocs },
    '@yaks/doc': { docs: docDocs },
  },
})

let read = (path: string) =>
  Deno.readTextFileSync(new URL(path, import.meta.url))

// Every balanced `{…}` in a text that parses as JSON. The guide is where the
// examples live — the format has no file of its own in this repo — so this is
// how the converter meets the ones people copy.
let braced = (text: string): unknown[] => {
  let out: unknown[] = []
  for (let i = 0; i < text.length; i++) {
    if (text[i] != '{') continue
    let depth = 0
    for (let j = i; j < text.length; j++) {
      if (text[j] == '{') depth++
      else if (text[j] == '}' && !--depth) {
        try {
          out.push(JSON.parse(text.slice(i, j + 1)))
        } catch { /* prose that happened to hold a brace */ }
        break
      }
    }
  }
  return out
}

// A manifest in a page, by its own shape: a JSON Schema document.
let manifest = (v: unknown): v is VocabDoc =>
  !!v && typeof v == 'object' && !Array.isArray(v) &&
  !!(v as VocabDoc).$defs

let sources: [string, string][] = [
  ['manifest.ts EXAMPLE', EXAMPLE],
  ['docs.md', read('./public/docs.md')],
  ...PAGES.map((p): [string, string] => [
    `docs/${p.slug}.md`,
    read(`./public/docs/${p.slug}.md`),
  ]),
]

// Each example by the page it is on, its place there and what it declares, so
// a failure says which one to open.
let examples = sources.flatMap(([where, text]) =>
  braced(text).filter(manifest).map((m, i) =>
    [`${where} #${i + 1} (${Object.keys(m.$defs!).join(', ')})`, m] as const
  )
)

// The names a deploy refuses, read from the Worker's whole words once.
reserved()

test('no example of vocab.json declares a word the platform already has', () => {
  for (let [where, m] of examples) unsaid(m, {}, where)
})

test('the guide has its examples of vocab.json', () => {
  // The guide is full of them; finding almost none means the extractor broke,
  // not that the examples went away.
  assert(examples.length >= 15, `only ${examples.length} examples found`)
})

for (let [where, m] of examples) {
  test(`${where} loads`, () => {
    let v = appVocab(m)
    // A command is a declaration too, and deploys against the words beside it.
    parseTools(m, v.comps, where)
    for (let [name, schema] of Object.entries(m.$defs ?? {})) {
      // A rule or a command is a declaration and not a component: it has a
      // match or a template where a component has properties, and no table is
      // raised for it.
      if (schema.rule || schema.tool) continue
      assertEquals(
        v.comp(name)?.writable.sort(),
        Object.keys(schema.properties ?? {}).sort(),
        where,
      )
    }
  })
}
