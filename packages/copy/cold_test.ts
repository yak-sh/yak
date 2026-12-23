import { equal, suite } from '@yaks/testing'
import { appWords, COLD, coldReader, odd, onPage } from './mod.ts'

let page = {
  text: 'Wren’s Stall\nSold out marks come straight from the stall.\nOrder',
  for: 'my farm stand',
}
let said = (...lines: string[]) =>
  JSON.stringify({ odd: lines.map((line) => ({ line, why: 'odd' })) })

suite('a cold reader', ({ it }) => {
  it('is shown only its instructions and the page', async () => {
    let asked: string[] = []
    await coldReader((instructions, text) => {
      asked.push(instructions, text)
      return Promise.resolve(said())
    })(page)
    equal(asked, [
      COLD,
      'The page is for: my farm stand\n\nThe page:\n' + page.text,
    ])
  })

  it('names the lines the page holds, however the reply spaces or quotes them', () =>
    equal(
      odd(
        'Here: ' + said('  “sold out marks come  straight from the stall.”'),
        page,
      ).map((o) => o.line),
      ['sold out marks come  straight from the stall.'],
    ))

  it('names nothing the page does not hold, nor from a reply it cannot read', () => {
    equal(odd(said('We never sell your data.'), page), [])
    equal(odd('nothing odd', page), [])
    equal(odd('{"odd": "none"}', page), [])
  })

  it('asks nothing of a page with no text', async () => {
    let asked = 0
    let read = coldReader(() => Promise.resolve(String(++asked)))
    equal(await read({ text: ' \n' }), [])
    equal(asked, 0)
  })

  it("names, of an app's words, only the lines one of its pages holds", () =>
    equal(
      onPage([
        { line: '“Sold out marks come straight from the stall.”', why: 'x' },
        { line: 'We never sell your data.', why: 'y' },
      ], page.text).map((o) => o.why),
      ['x'],
    ))

  it('takes a single word only for a label of its own, never for part of one', () => {
    let held = (line: string, text: string) =>
      onPage([{ line, why: 'x' }], text).length == 1
    let text = 'Home\nSpiritual health\nSpiritual gifts\nSettings\nREFRESH'
    equal(['health', 'gifts', 'settings'].filter((l) => held(l, text)), [])
    equal(['Settings', '“Settings”', 'Refresh'].map((l) => held(l, text)), [
      true,
      true,
      true,
    ])
    equal(held('spiritual  Health', text), true)
    // Inline controls run together in a browser's text.
    equal(held('Refresh', 'RefreshAgent guide'), true)
    equal(held('Settings', 'HomeSettings'), true)
    equal(held('health', 'Unhealthy'), false)
  })

  it("is shown an app's words: its copy, markup and JSX, never its code", () => {
    let cases: [string, Record<string, string>, string][] = [
      ['copy snippets and lists', {
        'copy.json':
          '{"hero": {"title": "Recipes", "tips": ["Salt", "Taste"]}}',
      }, 'Recipes\nSalt\nTaste'],
      ['markup without scripts, styles or comments', {
        'index.html':
          '<title>Box</title><style>p{}</style><!-- note --><p>Fish &amp; chips</p><script>let a = 1 < 2 > 0</script>',
      }, 'Box\nFish & chips'],
      ['worded attributes', {
        'main.tsx':
          `<input placeholder="Search recipes" aria-label='Search' value={q} />`,
      }, 'Search recipes\nSearch'],
      ['no copy key or other data attribute', {
        'index.html':
          '<a data-copy-title="settings" data-label="health" title="Your settings">Open</a>',
      }, 'Open\nYour settings'],
      ['no code, nor a copy file that is not JSON yet', {
        'copy.json': '{"a": ',
        'app.ts': 'let a = b < c && d > e',
        'data.json': '{"a":"b"}',
      }, ''],
      ['JSX text, never the code around or inside it', {
        'main.tsx': [
          "let [a, setA] = useState<string>('')",
          'let pairs = xs.sort((a, b) => b[1] - a[1]); let i = 0, j = 0; while (i < n && j > 0) i++',
          'return <main><h1>Ledger</h1>{rows.length ? rows.map((r) => <p key={r.id}>{r.name} owes</p>) : <p>No entries yet</p>}</main>',
        ].join('\n'),
      }, 'Ledger\nowes\nNo entries yet'],
      [
        'each line once',
        { 'a.html': '<b>Save</b>', 'b.tsx': '<b>Save</b>' },
        'Save',
      ],
    ]
    for (let [name, files, text] of cases) equal(appWords(files), text, name)
  })
})
