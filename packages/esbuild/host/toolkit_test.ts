import { equal, ok, test } from '@yaks/testing'
import {
  brief,
  declared,
  exported,
  handRolled,
  handRolledIn,
  listed,
  withoutKit,
} from './toolkit.ts'

let kit = declared(
  [
    {
      name: '@yaks/ui',
      description: 'UI parts with variants. Compose kits with themes.',
      runs: { '.': ['browser'] },
    },
    { name: '@yaks/sqlite', description: 'SQLite storage.', runs: {} },
    {
      name: '@yaks/maps',
      description: 'Maps in an app’s colours.',
      runs: { './map': ['browser'] },
    },
    { name: 'react', description: 'Not ours.', runs: { '.': ['browser'] } },
  ],
  {
    ui: `export { Button, drawButton } from './Button.ts'
export { type Col, Table, type TableProps } from './Table.ts'
export { Cards, Cards as Grid } from './Cards.ts'
export let Modal = () => null`,
    ux: `export {
  Fields, // labelled controls
  type FieldSpec,
} from './Fields.ts'
export { Submit, TAKE, drag, useStoreEdit } from './Submit.ts'`,
  },
)

test('the toolkit is the browser packages and the parts the kit exports', () => {
  equal(kit, {
    ui: ['Button', 'Cards', 'Grid', 'Modal', 'Table'],
    ux: ['Fields', 'Submit', 'useStoreEdit'],
    packages: [
      { name: '@yaks/maps', says: 'Maps in an app’s colours.' },
      { name: '@yaks/ui', says: 'UI parts with variants.' },
    ],
  })
})

test('a module exports its values, renamed ones by their new name', () => {
  equal(
    exported(
      'export { a, type B, c as d }\nexport async function e() {}\nexport class F {}',
    ),
    ['a', 'd', 'e', 'F'],
  )
})

test('the guide page lists each part, package and feature with its page', () => {
  let page = listed(
    kit,
    [{ slug: 'store', brief: 'live data' }],
    (s) => `/docs/${s}.md`,
  )
  ok(page.includes('- **@yaks/maps**: Maps in an app’s colours.'), page)
  ok(
    page.includes(
      '@yaks/ux**, what a screen does: Fields, Submit, useStoreEdit.',
    ),
    page,
  )
  ok(page.includes('- [store](/docs/store.md): live data'), page)
})

test('the instructions name every part, package and page', () => {
  let said = brief(kit, [{ slug: 'store', brief: 'live data' }])
  for (let name of ['Button', 'useStoreEdit', '@yaks/maps', 'store']) {
    ok(said.includes(name), name)
  }
})

let rolled = (files: Record<string, string>) => handRolled(files, kit)

test('a page drawing its own controls without the kit is told the parts that draw them', () => {
  equal(
    rolled({
      'index.html': '<form><button>Add</button></form><table></table>',
      'theme.css': 'button { color: red }',
    }),
    'index.html draws buttons, a form and a table of its own, without the kit. Draw them with @yaks/ui\'s Button and Table, and @yaks/ux\'s Fields and Submit, in the app\'s own theme, before deploying. Writing an app\'s own files, blank or not, still takes the kit: name "@yaks/ui": "platform" in package.json and import the parts in a page module (guide with page kits).',
  )
})

test('a page asking for the kit, or drawing no control, is told nothing', () => {
  equal(
    rolled({
      'main.tsx': "import { Button } from '@yaks/ui'\n<button>raw</button>",
      'index.html': '<div id="app"></div><!-- <button> -->',
      'about.html': '<p>Plain words.</p>',
    }),
    undefined,
  )
})

test('a control the kit has no part for goes unnamed', () => {
  let checks = '<select></select><input type="checkbox">'
  equal(rolled({ 'a.html': checks }), undefined)
  ok(rolled({ 'a.html': checks + '<dialog></dialog>' })!
    .startsWith(
      "a.html draws a dialog of its own, without the kit. Draw them with @yaks/ui's Modal,",
    ))
})

test('an app is read for its own page sources, never what it vendored or built', async () => {
  let files: Record<string, string> = {
    'index.html': '<button>Add</button>',
    'dist/index.html': '<dialog></dialog>',
    'node_modules/x/a.js': '<form></form>',
    'photo.png': '<table>',
  }
  let read: string[] = []
  let said = await handRolledIn(Object.keys(files), (p) => {
    read.push(p)
    return Promise.resolve(files[p])
  }, kit)
  equal(read, ['index.html'])
  ok(said!.startsWith('index.html draws buttons of its own'), said)
})

test('an app without the kit is told what it gave up and what its own files start from', () => {
  let said = withoutKit(kit)
  ok(said.includes("kit's parts (Button, Modal, Table and the rest)"), said)
  ok(said.includes('"@yaks/ui": "platform"'), said)
  ok(
    said.includes(
      'from @yaks/ui parts (Button, Modal) and @yaks/ux (Fields, Submit)',
    ),
    said,
  )
})

test('recall requests belong to actual exports and browser packages', () => {
  let kit = declared(
    [{
      name: '@yaks/ui',
      runs: { '.': ['browser'] },
      asks: ['Make the controls match.'],
    }],
    {
      ui: `// @ask Button "Give me a way to open this."
export { Button } from './Button.ts'
// @ask Removed "This export no longer exists."`,
      ux: '',
    },
  )
  equal(kit.packages[0].asks, ['Make the controls match.'])
  equal(kit.partAsks, { '@yaks/ui/Button': ['Give me a way to open this.'] })
})
