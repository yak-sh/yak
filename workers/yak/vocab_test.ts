// The Worker's own words: its stores are configured as each kind needs. What
// storesOf does with any words is checked beside it (@yaks/store
// store-words_test.ts), and the guide's examples of an app's words beside the
// guide (plugins/yaks-app/guide-examples_test.ts).
import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { schema } from '@yaks/sqlite'
import type { Stmt } from '@yaks/sql'
import { appVocab, gitVocab, platformVocab } from './vocab.ts'
import { numbered } from '@yaks/store/manifest-words'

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

let bareTables = new Set(tablesOf(schema(appVocab())))

test('none of the fleet vocabulary comes with it', () => {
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
    assert(!bareTables.has(word), `an app's store still plants ${word}`)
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
