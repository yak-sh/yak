import { test } from '@yaks/testing'
import { assertEquals, assertStringIncludes } from '@std/assert'
import './html-rewriter.ts'
import { type Copy, copyPage, filled } from '@yaks/serving/page-copy'

let copy: Copy = {
  hero: { title: 'Build, host & share <web> apps', kicker: '100% %%{yours}' },
  cost: {
    limits: 'Tax is included. %{plans}.',
    plans: 'Compare plans',
    swap: '%{b} then %{a}',
    twice: '%{a} or %{a}',
    gone: 'No link now.',
  },
  search: { hint: 'Find a "recipe"' },
  page: { about: 'Dinner, kept' },
  pic: 'Look: %{img} there',
  always: ['Members & guests', 'Visitors', '<Exports>'],
  none: [],
}

let fills = (html: string) => filled(new Response(html), copy).text()

let cases: [string, string, string][] = [
  [
    'a snippet replaces what the element held',
    '<h1 data-copy="hero.title">Old <b>words</b></h1>',
    '<h1 data-copy="hero.title">Build, host &amp; share &lt;web&gt; apps</h1>',
  ],
  [
    'an escaped slot is text',
    '<p data-copy="hero.kicker"></p>',
    '<p data-copy="hero.kicker">100% %{yours}</p>',
  ],
  [
    'a key the file lacks leaves the element as written',
    '<p data-copy="hero.missing">As <i>written</i></p>',
    '<p data-copy="hero.missing">As <i>written</i></p>',
  ],
  [
    'an attribute takes its snippet',
    '<input data-copy-placeholder="search.hint" placeholder="old">' +
    '<meta name="description" data-copy-content="page.about">',
    '<input data-copy-placeholder="search.hint" placeholder="Find a &quot;recipe&quot;">' +
    '<meta name="description" data-copy-content="page.about" content="Dinner, kept">',
  ],
  [
    'a slot keeps its child, which fills its own snippet',
    '<p data-copy="cost.limits">Old text <a href="/pricing" data-copy-slot="plans" data-copy="cost.plans">old</a> more</p>',
    '<p data-copy="cost.limits">Tax is included. <a href="/pricing" data-copy-slot="plans" data-copy="cost.plans">Compare plans</a>.</p>',
  ],
  [
    'what fills no slot goes',
    '<p data-copy="cost.limits"><svg><path d="M0"/></svg><br><a data-copy-slot="plans">x</a><em>y</em></p>',
    '<p data-copy="cost.limits">Tax is included. <a data-copy-slot="plans">x</a>.</p>',
  ],
  [
    'a void element fills a slot',
    '<p data-copy="pic"><img data-copy-slot="img" src="a.png"></p>',
    '<p data-copy="pic">Look: <img data-copy-slot="img" src="a.png"> there</p>',
  ],
  [
    'a slot passed over by a later one shows by name',
    '<p data-copy="cost.swap"><i data-copy-slot="a">A</i><i data-copy-slot="b">B</i></p>',
    '<p data-copy="cost.swap">%{b} then <i data-copy-slot="a">A</i></p>',
  ],
  [
    'a slot named twice is filled once',
    '<p data-copy="cost.twice"><i data-copy-slot="a">A</i></p>',
    '<p data-copy="cost.twice"><i data-copy-slot="a">A</i> or %{a}</p>',
  ],
  [
    'a slot child the snippet no longer names goes',
    '<p data-copy="cost.gone">See <a data-copy-slot="plans">plans</a></p>',
    '<p data-copy="cost.gone">No link now.</p>',
  ],
  [
    'a slot child the snippet no longer names goes, its own snippet too',
    '<p data-copy="cost.gone">See <b data-copy-slot="x" data-copy="cost.plans">x</b></p>',
    '<p data-copy="cost.gone">No link now.</p>',
  ],
  [
    'what follows a filled element is left alone',
    '<div><p data-copy="cost.limits"><a data-copy-slot="plans">x</a></p> after <b>it</b></div>',
    '<div><p data-copy="cost.limits">Tax is included. <a data-copy-slot="plans">x</a>.</p> after <b>it</b></div>',
  ],
  [
    'a list has an item for each of its snippets, drawn as its first',
    '<ul data-copy-list="always"><li class="Plan_Item" title="a &amp; &quot;b&quot;">Old <b>one</b></li></ul>',
    '<ul data-copy-list="always"><li class="Plan_Item" title="a &amp; &quot;b&quot;">Members &amp; guests</li>' +
    '<li class="Plan_Item" title="a &amp; &quot;b&quot;">Visitors</li><li class="Plan_Item" title="a &amp; &quot;b&quot;">&lt;Exports&gt;</li></ul>',
  ],
  [
    'a list removes the items it no longer has',
    '<ol data-copy-list="always"> <li>a</li> <li>b<i>!</i></li> <li>c</li> <li>d</li> </ol><p>after</p>',
    '<ol data-copy-list="always"> <li>Members &amp; guests</li> <li>Visitors</li> <li>&lt;Exports&gt;</li>  </ol><p>after</p>',
  ],
  [
    'an empty list has no items',
    '<ul data-copy-list="none"><li>a</li><li>b</li></ul>',
    '<ul data-copy-list="none"></ul>',
  ],
  [
    'a list the file lacks is as written, its items filled as snippets',
    '<ul data-copy-list="nope"><li data-copy="page.about">a</li></ul>',
    '<ul data-copy-list="nope"><li data-copy="page.about">Dinner, kept</li></ul>',
  ],
]

for (let [name, html, want] of cases) {
  test(`page copy: ${name}`, async () => assertEquals(await fills(html), want))
}

test('page copy: a page with no copy is the same response', () => {
  let page = new Response('<p data-copy="hero.title">x</p>')
  assertEquals(filled(page, null), page)
})

test('localized page links to each language and exposes a suggestion on the translated snippet', async () => {
  let html = '<!doctype html><html lang="en"><head>' +
    '<link rel="canonical" href="/book/"></head><body>' +
    '<nav data-copy-languages></nav><h1 data-copy="title"></h1>' +
    '<button data-copy-suggest="title" hidden></button></body></html>'
  let original = { title: 'Welcome' }
  let res = copyPage(
    new Response(html),
    {
      copy: { title: 'Välkommen' },
      lang: 'sv',
      config: {
        default: 'en',
        languages: { sv: { label: 'Svenska' } },
        suggestions: true,
      },
      source: original,
    },
    'https://space.yaks.app/book/?lang=sv',
    3,
  )
  assertEquals(res.headers.get('content-language'), 'sv')
  let page = await res.text()
  assertStringIncludes(page, '<html lang="sv"')
  assertStringIncludes(
    page,
    '<link rel="canonical" href="https://space.yaks.app/book/?lang=sv">',
  )
  assertStringIncludes(
    page,
    '<link rel="alternate" hreflang="en" href="https://space.yaks.app/book/?lang=en">',
  )
  assertStringIncludes(page, '<a href="/book/?lang=sv" lang="sv"')
  assertStringIncludes(page, '>Svenska</a>')
  assertStringIncludes(page, '<h1 data-copy="title">Välkommen</h1>')
  assertStringIncludes(
    page,
    '<button data-copy-suggest="title" type="button">Suggest a better translation</button>',
  )
})
