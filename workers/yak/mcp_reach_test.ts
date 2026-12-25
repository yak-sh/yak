// Reads and writes across every app a caller can reach, and what the month
// cost them, through the whole kernel (probe.ts `kernel`).
import { test } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertMatch,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import {
  client,
  connector,
  kernel,
  meta,
  num,
  seed,
  txt,
  unique,
  vocabFile,
} from './probe.ts'
import { FREE } from '@yaks/platform/plans'
import { monthOf } from '@yaks/billing/meter'
import type { Listed } from '@yaks/directory/app-list-tool'
import { minted } from './mcp-probe.ts'
import type { Hit } from '@yaks/graph/hit'

let k = await kernel()

// Two apps of one person's, each with a word of its own, which the write and
// read cases below share. The write's entity dies at its end, so the read
// finds only its own rows.
let spanner = await k.account()
let spanning = connector(k, spanner.cookie)
let wordy = async (
  who: ReturnType<typeof connector>,
  slug: string,
  comp: string,
  props: Record<string, unknown>,
  access?: string,
) => {
  await who.tool('app_new', {
    blank: true,
    slug,
    title: slug,
    ...(access ? { access } : {}),
  })
  await who.tool('app_files', {
    app: slug,
    files: [{ path: 'vocab.json', content: vocabFile({ [comp]: props }) }],
  })
  await who.tool('app_deploy', { app: slug })
}
await wordy(spanning, 'recipes', 'recipe', { serves: num })
await wordy(spanning, 'lending', 'loan', { to: txt })

// A write is routed by component (T-32700): each one goes to the app that
// declares it, a shared one to the app named or the app the entity already
// lives in, and the parts are admitted everywhere before any of them commits.
test('a write with no app routes each component to its own app', async () => {
  let agent = spanning
  let rows = async (filter: string, app?: string) =>
    JSON.parse(
      await agent.tool('graph_query', { filter, ...(app ? { app } : {}) }),
    ) as {
      entity: { eid: string }
      doc?: { title: string }
      recipe?: { serves: number }
      loan?: { to: string }
      created?: { by: string | { eid: string; name: string } }
      _stores?: Record<string, string>
    }[]

  // A new entity with one app's word: the title rides with it, because a
  // shared word with nowhere else to go belongs to the app whose own words
  // are in the same bundle.
  let said = await agent.tool('graph_apply', {
    entities: [{
      entity: { eid: '$cake' },
      doc: { title: 'Lemon cake' },
      recipe: { serves: 4 },
    }],
  })
  let cake = minted(said, '$cake')
  assertEquals(
    (await rows(`.doc&id=${cake}`, 'recipes')).map((r) => r.entity.eid),
    [cake],
  )
  assertEquals((await rows(`.doc&id=${cake}`, 'lending')).length, 0)

  // A rehearsal answers what the kept write would have, name resolved, and
  // keeps none of it: not in the app's store, not anywhere.
  let pie = minted(
    await agent.tool('graph_apply', {
      bundles: [{
        entity: { eid: '$pie' },
        doc: { title: 'Apple pie' },
        recipe: { serves: 6 },
      }],
      check: true,
    }),
    '$pie',
  )
  assert(pie != '$pie')
  assertEquals(
    (await rows(`.doc&id=${cake},${pie}`, 'recipes')).map((r) => r.entity.eid),
    [cake],
  )

  // One bundle wearing two apps' words: the loan is the lending app's row,
  // the retitle lands where the title already lives, and the call is one.
  let spans = JSON.parse(
    await agent.tool('graph_apply', {
      entities: [{
        entity: { eid: cake },
        doc: { title: 'Lemon drizzle' },
        loan: { to: 'Maya' },
      }],
    }),
  ) as {
    entity: { eid: string }
    doc?: { title: string }
    loan?: { to: string }
    $actor?: unknown
  }[]
  // And one bundle back, though two stores each answered their own half
  // (T-34294) — with none of the `$` words the pipeline speaks in.
  assertEquals(spans.length, 1)
  assertEquals(spans[0].entity.eid, cake)
  assertEquals(spans[0].doc!.title, 'Lemon drizzle')
  assertEquals(spans[0].loan!.to, 'Maya')
  assertEquals(spans[0].$actor, undefined)
  // Where each half landed is what the stores themselves say.
  assertEquals(
    (await rows(`id=${cake}`, 'recipes'))[0].doc!.title,
    'Lemon drizzle',
  )
  assertEquals((await rows(`id=${cake}`, 'lending'))[0].loan!.to, 'Maya')
  let [bundle] = await rows(`id=${cake}`)
  assertEquals(bundle.recipe!.serves, 4)
  assertEquals(bundle.loan!.to, 'Maya')
  assertMatch(bundle._stores!.doc, /\/recipes$/)
  assertMatch(bundle._stores!.loan, /\/lending$/)

  // A routed write carries the same vouch a page's write does, so a store
  // it lands in — one that had never met this person — mints them with a
  // name and the byline reads as one: `created.by` is {eid, name} in the
  // lending store, and the fan-out says the same (C-32800 item 5).
  for (
    let by of [
      (await rows('.loan&.created', 'lending'))[0].created!.by,
      (await rows('.loan&.created'))[0].created!.by,
    ]
  ) {
    assertEquals(typeof by == 'string' ? by : by.name, spanner.name)
  }

  // A refusal in one store leaves the other unwritten: every part is
  // admitted before any of them commits.
  await assertRejects(
    () =>
      agent.tool('graph_apply', {
        entities: [{
          entity: { eid: cake },
          recipe: { serves: 12 },
          loan: { to: 'Bo' },
          was: { loan: { to: 'f'.repeat(64) } },
        }],
      }),
    Error,
    'lending',
  )
  assertEquals((await rows(`id=${cake}`))[0].recipe!.serves, 4)
  assertEquals((await rows(`id=${cake}`))[0].loan!.to, 'Maya')

  // A shared word on a new entity that two apps could equally claim is a
  // question, not a guess.
  await assertRejects(
    () =>
      agent.tool('graph_apply', {
        entities: [{
          entity: { eid: '$zester' },
          doc: { title: 'Zester' },
          recipe: { serves: 1 },
          loan: { to: 'Bo' },
        }],
      }),
    Error,
    'which app should doc go in?',
  )

  // Arguments sent as a string are the caller's mistake, answered as one.
  await assertRejects(
    () => agent.tool('graph_apply', JSON.stringify({ bundles: [] })),
    Error,
    'not a string',
  )

  // Death is the whole entity's: it clears every store holding a piece.
  await agent.tool('graph_apply', {
    entities: [{ entity: { eid: cake }, tombstone: {} }],
  })
  assertEquals((await rows(`id=${cake}`)).length, 0)
  assertEquals((await rows(`id=${cake}`, 'recipes')).length, 0)
  assertEquals((await rows(`id=${cake}`, 'lending')).length, 0)
})

// An entity spans apps (T-32699): a read that names no app asks every store
// the caller can reach and answers one bundle per eid — and only the stores
// they can reach.
test('a read with no app composes every app the caller can reach', async () => {
  let agent = spanning

  // One entity, its title and recipe in one app, its loan in the other:
  // the eid is minted by the caller, so it names the same thing in both.
  let cake = crypto.randomUUID()
  await agent.tool('graph_apply', {
    app: 'recipes',
    entities: [{
      entity: { eid: cake },
      doc: { title: 'Lemon cake' },
      recipe: { serves: 4 },
    }],
  })
  let pancakes = minted(
    await agent.tool('graph_apply', {
      app: 'recipes',
      entities: [{
        entity: { eid: '$pancakes' },
        doc: { title: 'Pancakes' },
        recipe: { serves: 2 },
      }],
    }),
    '$pancakes',
  )
  let zester = minted(
    await agent.tool('graph_apply', {
      app: 'lending',
      entities: [
        { entity: { eid: cake }, loan: { to: 'Maya' } },
        {
          entity: { eid: '$zester' },
          doc: { title: 'Lemon zester' },
          loan: { to: 'Bo' },
        },
      ],
    }),
    '$zester',
  )

  // `id=` with no app answers everything known about it, in one bundle,
  // saying which app holds which component.
  let rows = async (filter: string, who = agent, app?: string) =>
    JSON.parse(
      await who.tool('graph_query', { filter, ...(app ? { app } : {}) }),
    ) as {
      kind: string
      entity: { eid: string }
      doc?: { title: string }
      recipe?: { serves: number }
      loan?: { to: string }
      created?: { by: string; at: string }
      _stores?: Record<string, string>
    }[]
  let [bundle] = await rows(`id=${cake}`)
  assertEquals(bundle.doc!.title, 'Lemon cake')
  assertEquals(bundle.recipe!.serves, 4)
  assertEquals(bundle.loan!.to, 'Maya')
  // An app's own word is what the entity IS, and the composition says where
  // each component lives.
  assertEquals(bundle.kind, 'recipe')
  assertMatch(bundle._stores!.recipe, /\/recipes$/)
  assertMatch(bundle._stores!.loan, /\/lending$/)
  let [recipe] = await rows(`id=${cake}&.fields=recipe`)
  assertEquals(recipe.recipe, { serves: 4 })
  assertEquals(recipe.doc, undefined)

  // A filter naming two apps' words is intersected at the door: the cake
  // wears both, the pancakes and the zester wear one each.
  assertEquals(
    (await rows('.recipe&.loan')).map((r) => r.entity.eid),
    [cake],
  )
  // An answer carries the components the filter names and no more, so the
  // title is asked for beside the recipe.
  assertEquals(
    (await rows('.recipe&?doc')).map((r) => r.doc!.title),
    ['Lemon cake', 'Pancakes'],
  )
  assertEquals((await rows('.recipe')).map((r) => r.doc), [
    undefined,
    undefined,
  ])
  // `.recipe&?loan` is the composition asked for by name: every recipe,
  // wearing the lending app's loan where it has one.
  assertEquals(
    (await rows('.recipe&?loan')).map((r) => r.loan?.to),
    ['Maya', undefined],
  )
  // The fan-out answers what a single store answers (C-32800 items 2-4).
  // A request rides anywhere in the line, last included: it asks for a
  // component beside the filter and narrows nothing, so a store that never
  // planted the word answers the same rows without it — which is what the
  // guide's own example asks of the app the person names.
  assertEquals(await rows('.recipe&?loan'), await rows('?loan&.recipe'))
  assertEquals(
    (await rows('.recipe&?loan', agent, 'recipes')).map((r) =>
      r.recipe!.serves
    ),
    [4, 2],
  )
  // The kind follows the component the filter required, whichever clause
  // comes first, and `*` is every component wherever it lives: @yaks/reach
  // mod_test.ts's.
  // A stamp named in the filter comes back from the fan-out too: the
  // listing rule is cut by the caller's own line, not by the `id=` the
  // composition gathers with, which dropped every byline (item 4).
  assertEquals(
    await rows('.recipe&.created'),
    await rows('.recipe&.created', agent, 'recipes'),
  )
  assertEquals(
    (await rows('.recipe&.created')).map((r) => !!r.created?.at),
    [true, true],
  )
  // `.doc` is a platform word both stores speak, so the answer is both
  // apps' rows — and the cake is one row, not two. Scope the fixtures by
  // identity because each store also carries its schema's titled entities.
  assertEquals(
    (await rows(`.doc&.entity.eid=${cake},${pancakes},${zester}`))
      .map((r) => r.doc!.title),
    ['Lemon cake', 'Pancakes', 'Lemon zester'],
  )
  // A word nobody planted is nobody's, and the store's own sentence says so
  // rather than an empty answer.
  await assertRejects(
    () => agent.tool('graph_query', { filter: '.sandwich' }),
    Error,
    'unknown prop',
  )
  // A backlink is the grammar's, never a word an app must declare: the rows
  // the person wrote come back with no app named.
  let { eid: me } = (await rows(`id=${cake}&?created`))[0].created!
    .by as unknown as { eid: string }
  let mine = (await rows(`.recipe&.refs=${me}`)).map((r) => r.entity.eid)
  assertEquals(mine.sort(), [cake, pancakes].sort())
  // A slip names the word it is closest to, and the app's own words say
  // what the app declares.
  let refused = (args: Record<string, unknown>) =>
    agent.tool('graph_query', args).then(() => '', (e: Error) => e.message)
  assertStringIncludes(
    await refused({ q: '.recipy' }),
    '(closest declared: .recipe)',
  )
  assertStringIncludes(
    await refused({ q: '.sandwich', app: 'lending' }),
    "the app's vocab.json does not declare it (it declares .loan)",
  )
  // Search with no app merges the ranked hits of every app.
  let found = (await agent.answer('search', { text: 'lemon' })).rows
  assertEquals(
    found.filter((r) => [cake, pancakes, zester].includes(r.entity.eid))
      .map((r) => (r.hit as Hit).title).sort(),
    ['Lemon cake', 'Lemon zester'],
  )
  // A hit is its entity and line alone; graph_show reads the whole row,
  // the app's own components with it.
  let shown = await agent.answer('graph_show', { ids: [cake] })
  assertEquals(
    (shown.rows as { recipe?: { serves: number } }[])[0].recipe?.serves,
    4,
  )
  // What a search reads is what the vocabulary declares searched — @yaks/doc
  // says so of its title and body, and a property that declares nothing is
  // stored, readable, and not found by a bare word. These two apps declare
  // nothing of their own; the one below declares `"search": true` and is
  // found by it.
  await agent.tool('graph_apply', {
    app: 'lending',
    entities: [{
      entity: { eid: '$marzipan' },
      doc: { title: 'Kitchen notes' },
      loan: { to: 'marzipan' },
    }],
  })
  assertEquals(
    (await agent.answer('search', { text: 'marzipan' })).rows.map((r) =>
      (r.hit as Hit).title
    ),
    [],
  )

  // A bare word is a text pred in the query grammar, so narrowing a search
  // is graph_query with the words in the line — and the ordinary rule about
  // which components an answer carries is back with it.
  let narrowed = JSON.parse(
    await agent.tool('graph_query', { q: 'lemon&.recipe' }),
  ) as { doc?: { title: string }; recipe: { serves: number } }[]
  assertEquals(narrowed.map((r) => r.recipe.serves), [4])
  assertEquals(narrowed.map((r) => r.doc), [undefined])

  // What another person keeps in their own space is not in reach: her app
  // is private, he is nobody there, and her component never appears on the
  // bundle he reads — even though it is written on the same eid.
  let maya = await k.account()
  let hers = connector(k, maya.cookie)
  await wordy(hers, 'diary', 'entryline', { note: txt }, 'private')
  await hers.tool('graph_apply', {
    app: 'diary',
    entities: [{ entity: { eid: cake }, entryline: { note: 'he baked it' } }],
  })
  assertEquals('entryline' in (await rows(`id=${cake}`))[0], false)
  // His word is not even a word in her reach: the one store she can read
  // never planted `recipe`, and a line every store in reach refuses is the
  // first store's sentence (reach.ts asked). It answered an empty set while
  // the grammar's learned words were process-wide — her parse borrowed his
  // store's vocabulary, in whichever order the isolate happened to plant
  // them (T-32814).
  assertStringIncludes(
    await rows('.recipe', hers).then(() => '', (e: Error) => e.message),
    'unknown prop: .recipe',
  )
  assertEquals((await rows(`id=${cake}`, hers))[0].entity.eid, cake)
})

// The meter as the agent reads it (T-32757): the hourly sweep's rows, seeded
// here through the one door into the meta store, come back in app_list beside
// the version. The sweep's own parse is usage_test.ts's; what this holds is
// that the word landed in the directory's store and that the answer says it.
test('app_list answers what the month cost', async () => {
  let metered35 = unique('metered35')
  let { cookie, eids, email } = await seed(k, [
    { slug: metered35, apps: ['recipes'] },
  ])
  let agent = connector(k, cookie)
  let month = monthOf(new Date())
  let at = new Date().toISOString()
  let spent = {
    month,
    requests: 1200,
    rows_read: 48358,
    rows_written: 1632,
    bytes: 252_706_816,
    at,
  }
  // What the sweep read of the space's photos and files: all of them the
  // app's (@yaks/billing/space-held).
  let files = 5 * 1024 ** 2
  await meta(k).apply([
    {
      entity: { eid: eids[`${metered35}/recipes`] },
      meter: { ...spent, files },
    },
    {
      entity: { eid: eids[metered35] },
      meter: { ...spent, files },
    },
  ])
  // A directory write empties the kernel's 30-second read cache
  // (directory.ts), and the seeding above went in through the graph tier,
  // which is not that door. The sweep itself writes through `stamp`, which
  // clears it; a test standing in for the sweep says so here instead of
  // waiting out a TTL.
  await agent.tool('space_set', {
    space: email.split('@')[0],
    title: 'Too',
  })
  let said = await agent.answer('app_list', { space: metered35 })
  let [space] = (said.value as { spaces: Listed[] }).spaces
  assertEquals(space.apps[0].usage, { requests: 1200, bytes: 252_706_816 })
  // What each app holds of the space's storage (T-124320), against the
  // space's ceilings, in words and as data.
  assertEquals(space.apps[0].held, { bytes: 252_706_816, files })
  assertEquals(space.standing.limits.bytes?.used, 252_706_816)
  assertEquals(space.standing.limits.files?.used, files)
  assertStringIncludes(
    said.text,
    'holds 241 MB of app data and 5 MB of photos and files',
  )
  assertStringIncludes(said.text, '5 MB of 1 GB of photos and files')

  // The one number analytics cannot answer: what a store weighs. It comes
  // off the store itself (graph.ts `/graph`), which is where the sweep
  // reads it, so a planted store already weighs something.
  let graph = await k.at(
    `${metered35}.yaks.app`,
    '/recipes/api/graph',
    {
      headers: { cookie },
    },
  )
  assert((await graph.json()).bytes > 0, 'the store says what it weighs')

  // Where the space stands against what it is allowed (T-32758), in the
  // same answer, in words and as data: nothing here is near a ceiling, so
  // the line names none.
  assertEquals(space.standing.tier, 'free')
  assertEquals(space.standing.limits.apps, { used: 1, limit: 5 })
  assertEquals(space.standing.limits.requests?.used, 1200)
  assertStringIncludes(
    said.text,
    '1 of 5 apps, 1,200 of 50,000 request units',
  )
  assert(!said.text.includes('limit'), said.text)

  // The app asked about, in full: its month, and the other address every
  // app has (T-34149), since nobody should have to derive a mailbox.
  assertEquals(space.apps[0].mailbox, `${metered35}.recipes@yaks.app`)
  let recipes = await agent.tool('app_list', {
    space: metered35,
    app: 'recipes',
  })
  assertStringIncludes(recipes, `email ${metered35}.recipes@yaks.app`)
  assertStringIncludes(recipes, 'this month 1,200 request units')
})

// The ceilings the agent sees coming (T-32758): a line at 80%, said once; the
// sixth app refused and the fifth not; data past 1 GB refused at the door.
test('the free tier: a warning once, then the refusals', async () => {
  let brim36 = unique('brim36')
  let heavySpace = unique('heavy36')
  let { cookie, eids, email } = await seed(k, [
    { slug: brim36, apps: ['one'] },
    { slug: heavySpace, apps: ['big'] },
  ])
  let agent = connector(k, cookie)
  let month = monthOf(new Date())
  let at = new Date().toISOString()
  let row = {
    month,
    rows_read: 0,
    rows_written: 0,
    at,
  }
  await meta(k).apply([
    // 81% of the request ceiling, and nothing else near one.
    {
      entity: { eid: eids[brim36] },
      meter: { ...row, requests: 40_500, bytes: 0 },
    },
    // A gigabyte held: the byte ceiling, exactly at it. The space's reading
    // says so, and so does the size its one app's store reported.
    {
      entity: { eid: eids[heavySpace] },
      meter: { ...row, requests: 0, bytes: 1024 ** 3 },
    },
    {
      entity: { eid: eids[`${heavySpace}/big`] },
      meter: { ...row, requests: 0, bytes: 1024 ** 3 },
    },
  ])
  // The seeding went in through the graph tier, which is not the door that
  // empties the directory's read cache; a directory write is.
  await agent.tool('space_set', {
    space: email.split('@')[0],
    title: 'Too',
  })

  // The line rides the unseen channel, once — the reply after is quiet. A
  // look-up leaves it unsaid: only a call that writes carries the channel.
  let chatgpt = connector(k, cookie, undefined, '/mcp/chatgpt')
  let listed = await agent.tool('app_list', { space: brim36 })
  assertStringIncludes(listed, 'space_sell')
  let restricted = await chatgpt.tool('app_list', { space: brim36 })
  assertStringIncludes(restricted, '40,500 of 50,000 request units')
  assert(
    !/space_sell|Plus plan|per sale|\/billing/.test(restricted),
    restricted,
  )
  let answer = await chatgpt.call('tools/call', {
    name: 'app_list',
    arguments: { space: brim36 },
  })
  assert(!JSON.stringify(answer).includes('/billing'))
  assert(!listed.includes('## ceiling'))
  // The listing's line for the space names the ceiling it is near.
  assertStringIncludes(listed, '40,500 of 50,000 request units')
  assertStringIncludes(listed, 'near the limit for request units')
  let files = { space: brim36, app: 'one' }
  assert(
    !(await agent.tool('app_files', { ...files, op: 'list' }))
      .includes('## ceiling'),
  )
  let said = await agent.tool('app_files', {
    ...files,
    op: 'write',
    path: 'said.txt',
    content: 'said',
  })
  // In the same line the listing says for the space.
  assertStringIncludes(said, `## ceiling\n${brim36}: This month`)
  assertStringIncludes(said, '40,500 of 50,000 request units')
  assertStringIncludes(said, 'near the limit for request units')
  let again = await agent.tool('app_files', { ...files, op: 'discard' })
  assert(!again.includes('## ceiling'), 'the ceiling line is said once')

  // Three more apps, then a fifth made here, which is the tier; the sixth is
  // refused (how many make a space full is usage_test.ts's).
  await meta(k).apply([2, 3, 4].map((n) => ({
    entity: { eid: crypto.randomUUID() },
    doc: { title: `A${n}` },
    app: {
      slug: `a${n}`,
      space: eids[brim36],
      store: `${brim36}/a${n}`,
      access: 'private',
    },
  })))
  await agent.tool('space_set', { space: email.split('@')[0], title: 'Apps' })
  let another = (slug: string) =>
    agent.tool('app_new', { blank: true, space: brim36, slug, title: slug })
  await another('a5')
  let sixth = await assertRejects(() => another('a6'), Error, 'which is 5 apps')
  let restrictedRefusal = await assertRejects(
    () =>
      chatgpt.tool('app_new', {
        blank: true,
        space: brim36,
        slug: 'a6',
        title: 'a6',
      }),
    Error,
    'which is 5 apps',
  )
  assert(
    !/Plus plan|Pro plan|\/billing|\$\d/.test(restrictedRefusal.message),
    restrictedRefusal.message,
  )
  // And where the ceiling lifts: the pricing page, never a checkout link
  // (usage.ts `atCeiling`).
  assertStringIncludes(
    sixth.message,
    `Compare paid plans in its settings: https://yaks.app/manage/${brim36}/billing`,
  )

  // Data past the ceiling is refused at the app's own door, in the
  // platform's sentence, the way every other refusal is (unseen.ts
  // `refusal`: a no is not a break).
  let heavy36 = client(k, `${heavySpace}.yaks.app`, 'big', cookie)
  let stopped = await heavy36.post([{
    entity: { eid: crypto.randomUUID() },
    doc: { title: 'one more' },
  }])
  assertEquals(stopped.status, 413)
  let why = (await stopped.json()).error
  assertEquals(why.code, 'space_full')
  assertStringIncludes(why.message, 'of app data')
  // What the space holds and which app holds it, so the agent can plan.
  assertStringIncludes(why.message, 'holds 1 GB (big 1 GB)')

  await meta(k).apply([{
    entity: { eid: eids[brim36] },
    meter: { ...row, requests: FREE.requests * 2 },
  }])
  await agent.tool('space_set', {
    space: email.split('@')[0],
    title: 'Quota',
  })
  // A month of visitors past the allowance is news for the owner, never a
  // closed door for the next visitor.
  let over = await k.at(`${brim36}.yaks.app`, '/one/api/graph')
  assertEquals(over.status, 200)
  await over.body?.cancel()
})

// An app that means something else by a word @yaks/people keeps is told its
// sign-ups leave those rows alone (@yaks/people `unlike`).
test('a deploy says when its individual is not the people package’s', async () => {
  let agent = connector(k, (await k.account()).cookie)
  await agent.tool('app_new', {
    blank: true,
    slug: 'scores',
    title: 'Scores',
  })
  await agent.tool('app_files', {
    app: 'scores',
    op: 'write',
    path: 'vocab.json',
    content: vocabFile({ individual: { first: num } }),
  })
  assertStringIncludes(
    await agent.tool('app_deploy', { app: 'scores' }),
    "individual differs from @yaks/people's individual",
  )
})

// An app that names @yaks/people speaks its words without declaring them, and
// its store runs the package's rule: a typed phone is matchable as E.164.
test('an app naming @yaks/people keeps its people by its rule', async () => {
  let agent = connector(k, (await k.account()).cookie)
  await agent.tool('app_new', {
    blank: true,
    slug: 'flock',
    title: 'Flock',
  })
  await agent.tool('app_files', {
    app: 'flock',
    files: [
      { path: 'vocab.json', content: vocabFile({ hymn: { title: txt } }) },
      {
        path: 'package.json',
        content: JSON.stringify({
          dependencies: { '@yaks/people': 'platform' },
        }),
      },
    ],
  })
  await agent.tool('app_deploy', { app: 'flock' })
  await agent.tool('graph_apply', {
    app: 'flock',
    entities: [{
      entity: { eid: '$ann' },
      individual: { first: 'Ann', phone: '(616) 555-0134' },
    }],
  })
  assertStringIncludes(
    await agent.tool('graph_query', {
      app: 'flock',
      q: '.individual&.fields=phone.number',
    }),
    '+16165550134',
  )
})
