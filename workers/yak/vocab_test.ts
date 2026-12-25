// The Worker's own words: every example the guide teaches loads against them,
// and its stores are configured as each kind needs. What storesOf does with any
// words is checked beside it (@yaks/store store-words_test.ts).
import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { schema } from '@yaks/sqlite'
import type { Stmt } from '@yaks/sql'
import { PAGES } from '../../plugins/yaks-app/guide.ts'
import { EXAMPLE } from '@yaks/store/manifest'
import { appVocab, gitVocab, platformVocab } from './vocab.ts'
import { numbered } from '@yaks/store/manifest-words'
import type { VocabDoc } from '@yaks/vocab'
import { parseTools } from '@yaks/tools/declared'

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

let examples = (): [string, VocabDoc][] => {
  let sources: [string, string][] = [
    ['vocab.ts EXAMPLE', EXAMPLE],
    ['docs.md', read('../../plugins/yaks-app/public/docs.md')],
    ...PAGES.map((
      p,
    ) =>
      [
        `docs/${p.slug}.md`,
        read(`../../plugins/yaks-app/public/docs/${p.slug}.md`),
      ] as [
        string,
        string,
      ]
    ),
  ]
  return sources.flatMap(([where, text]) =>
    braced(text).filter(manifest).map((m) => [where, m] as [string, VocabDoc])
  )
}

test('every example vocab.json in the repo loads', () => {
  let found = examples()
  // The guide is full of them; finding almost none means the extractor broke,
  // not that the examples went away.
  assert(found.length >= 15, `only ${found.length} examples found`)
  for (let [where, m] of found) {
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
  }
})

let tablesOf = (stmts: Stmt[]) =>
  stmts.flatMap((s) => s.t == 'create table' ? [s.name] : []).sort()

// Each index a schema declares, as `unique table column…`.
let indexes = (stmts: Stmt[]) =>
  stmts.flatMap((s) =>
    s.t == 'create index'
      ? [[
        s.unique ? 'unique' : 'index',
        s.on,
        ...s.cols.map((c) => c.t == 'col' ? c.name : c.t),
      ].join(' ')]
      : []
  )

let platformIndexes = indexes(schema(platformVocab()))

test('the platform declares the uniques its races are decided by', () => {
  for (
    let want of [
      'space slug',
      'app space slug',
      'app store',
      'member space person',
      'hostname name',
      'deploy app version',
      'published name',
    ]
  ) assert(platformIndexes.includes(`unique ${want}`), `no ${want}`)
  // And an address is no longer one of them (T-34657): `former` is history, so
  // two apps may hold one address a year apart. Which app answers at an address
  // now is the tools' word, not an index's. It is still indexed, to be found.
  assert(!platformIndexes.some((i) => i.startsWith('unique former')))
  assert(platformIndexes.includes('index former slug'))
})

test('none of the fleet vocabulary comes with it', () => {
  let mine = new Set(tablesOf(schema(appVocab())))
  // What must not come with it is the fleet's own working life: its canvas,
  // its memories, and the claims its agents hold. A transcript does come, for
  // the app's own models to answer in (D-40545).
  for (
    let word of [
      'canvas',
      'persona',
      'memory',
      'claim',
      'log',
      '_tx',
      '_change',
    ]
  ) {
    assert(!mine.has(word), `an app's store still plants ${word}`)
  }
})

let cookbook = appVocab({ $defs: { recipe: { properties: {} } } })

// Numbers are @yaks/id's, and an app never opted in (T-37831). The directory
// did: `memory_recall` orders by `.order=-entity.num`, which is a property or
// it is a refused filter — so the one place the plugin is loaded is the
// platform's own two stores.
let directoryWords = platformVocab(), gitWords = gitVocab()

test("an app has no numbers; the platform's own stores do", () => {
  assertEquals(cookbook.prop('entity', 'num'), undefined)
  assert(!numbered(cookbook))

  assert(numbered(directoryWords), 'the directory numbers its own')
  assert(numbered(gitWords), 'the object store numbers its own')
})
