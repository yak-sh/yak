// The connector through the whole kernel (probe.ts `kernel`), by subject.
import { test } from '@yaks/testing'
import { FEEDBACK } from './mail-config.ts'
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'

import {
  accepted,
  client,
  connector,
  kernel,
  letter,
  letters,
  meta,
  num,
  seed,
  signIn,
  txt,
  unique,
  vocabFile,
  when,
} from './probe.ts'
import { VERSION } from '@yaks/platform/running'
import { HELLO, minted } from './mcp-probe.ts'
import type { Hit } from '@yaks/graph/hit'

// The other direction (T-32950): an app's breaks reach the person's agent,
// and this is how the person reaches US. The tool writes a `report` row in
// the meta store, attributed to whoever's agent called it, and mails the same
// words to the platform's own address — the letter leading with what was
// said, since a person reads it at a glance.
// What the person said, kept as they said it (memory.ts, T-34473, T-34474).
// The whole point is that the words survive the conversation they were said
// in, so the proof is a second connection reading them without asking.
test('what the person said is kept, and read back whole', async () => {
  let k = await kernel()
  let kitchen42 = unique('kitchen42')
  try {
    let them = await seed(k, [{ slug: kitchen42, apps: ['recipes'] }])
    let agent = connector(k, them.cookie)
    let words = 'use grams, never cups'
    let kept = await agent.tool('memory_save', {
      said: words,
      // Three lines of context: the third is clamped off, because context is
      // the handle and never the summary.
      context: 'setting up the recipe app\nwe were on ingredients\nand this',
      about: 'recipes',
      space: kitchen42,
    })
    assertStringIncludes(kept, `"${words}"`)
    assertStringIncludes(kept, kitchen42)

    // The row, in the space's own store: the words verbatim in doc.body,
    // where the store's search index reads them, and the byline nobody typed.
    let rows = await meta(k).query(
      `.memory.space=${them.eids[kitchen42]}&?doc&?created`,
    )
    assertEquals(rows.length, 1)
    let one = rows[0] as unknown as {
      doc: { body: string }
      memory: { context: string; about: string; space: unknown }
      created: { by: { name: string } }
    }
    assertEquals(one.doc.body, words)
    assertEquals(
      one.memory.context,
      'setting up the recipe app\nwe were on ingredients',
    )
    assertEquals(one.memory.about, 'recipes')
    assertStringIncludes(JSON.stringify(one.memory.space), them.eids[kitchen42])
    assertEquals(one.created.by.name, them.name)

    // Recall by words: whole, with the context under it. Ranked by meaning
    // where the directory has a model to embed with, and by the words
    // themselves here, where it has none.
    let found = await agent.tool('memory_recall', {
      words: 'grams',
      space: kitchen42,
    })
    assertStringIncludes(found, `"${words}"`)
    assertStringIncludes(found, 'setting up the recipe app')
    assertStringIncludes(found, 'about the recipes app')
    // And words that match nothing answer the newest rather than nothing:
    // an agent told nothing was kept builds against preferences it could
    // have read.
    assertStringIncludes(
      await agent.tool('memory_recall', {
        words: 'how should it look',
        space: kitchen42,
      }),
      words,
    )

    // A memory with no sentence in it is an agent's note about a
    // conversation, which is the one thing this is not.
    let no = await assertRejects(
      () => agent.tool('memory_save', { said: '   ', space: kitchen42 }),
      Error,
    )
    assertStringIncludes(no.message, 'never your summary')

    // The next agent to connect gets it from `about` (T-34474). It rides
    // there rather than on the instructions since T-34632: what the person
    // said is their prose, and a host classifies the instructions it is
    // handed at connect.
    let fresh = connector(k, them.cookie)
    let said = await fresh.tool('about')
    assertStringIncludes(said, `## What ${them.name} has said`)
    assertStringIncludes(said, `"${words}"`)
    assertStringIncludes(said, 'setting up the recipe app')
    let init = await fresh.call('initialize', HELLO)
    assertEquals(init.instructions.includes(words), false)

    // Somebody else's space is somebody else's: they are not handed it, they
    // cannot ask for it, and their own space holds nothing.
    let ana = connector(k, (await signIn(k)).cookie)
    assertEquals((await ana.tool('about')).includes(words), false)
    let shut = await assertRejects(
      () => ana.tool('memory_recall', { space: kitchen42 }),
      Error,
    )
    assertStringIncludes(shut.message, `not a member of ${kitchen42}`)
    assertStringIncludes(
      await ana.tool('memory_recall', {}),
      'Nothing has been kept',
    )
  } finally {
    await k.stop()
  }
})

test('feedback reaches the platform, in the words it was said in', async () => {
  let k = await kernel()
  let kitchen43 = unique('kitchen43')
  try {
    let them = await seed(k, [{ slug: kitchen43, apps: ['recipes', 'board'] }])
    let agent = connector(k, them.cookie)
    let other = connector(k, them.cookie)
    await agent.call('initialize', HELLO)
    await other.call('initialize', HELLO)
    let app = { space: kitchen43, app: 'recipes' }
    await agent.tool('app_files', {
      ...app,
      files: [{ path: 'index.html', content: '<h1>Recipes</h1>' }],
    })
    await agent.tool('app_deploy', app)
    await agent.tool('app_files', {
      space: kitchen43,
      app: 'board',
      op: 'list',
    })

    let words = 'She said renaming an app is impossible to find. I looked ' +
      'for app_rename and there is no such tool.'
    let said = await agent.answer('feedback', {
      app: `${kitchen43}/recipes`,
      text: words,
    })
    // The transcript names the same thread as the structured response.
    let thread = (said.value as { thread: string }).thread
    assertStringIncludes(said.text, thread)
    assertStringIncludes(said.text, words)
    assertStringIncludes(said.text, `${kitchen43}/recipes v1`)

    // The letter: the words first, the context under a rule beneath them.
    let sent = await letter(k, FEEDBACK, 'app_rename')
    assertStringIncludes(sent.subject, 'feedback: She said renaming')
    assert(sent.body.startsWith(words), sent.body)
    assertStringIncludes(sent.body, `${them.name} <${them.email}>`)
    assertStringIncludes(sent.body, `${kitchen43}/recipes v1`)
    assertStringIncludes(sent.body, `https://${kitchen43}.yaks.app/recipes/`)
    assertStringIncludes(sent.body, `yaks.app ${VERSION}`)
    // To the feedback address alone, which the box files in the yaks.app
    // project and hands to Shep's own session; two addresses would put one
    // letter in whichever project's copy arrived first. Its answer goes in
    // the thread it names.
    assertEquals(sent.to, [FEEDBACK])
    assertStringIncludes(sent.body, `thread ${thread}`)
    assertStringIncludes(
      sent.body,
      `admin_support(thread: '${thread}', text: '<reply>')`,
    )

    // The row, in the meta store: the words, who said them, and where they
    // were standing — the app, the deploy it was serving, and the platform's
    // own release, none of which anyone was asked for.
    let rows = await meta(k).query(
      `.report&.created.by=${them.person}&?doc&?created`,
    )
    assertEquals(rows.length, 1)
    let one = rows[0] as unknown as {
      doc: { title: string; body: string }
      report: {
        app: unknown
        space: unknown
        version: number
        release: string
        at: string
      }
      created: { by: { name: string } }
    }
    assertEquals(one.doc.body, words)
    assertStringIncludes(one.doc.title, 'She said renaming')
    assertEquals(one.created.by.name, them.name)
    assertEquals(one.report.version, 1)
    assertEquals(one.report.release, VERSION)
    assertStringIncludes(
      JSON.stringify(one.report.app),
      them.eids[`${kitchen43}/recipes`],
    )
    assertStringIncludes(JSON.stringify(one.report.space), them.eids[kitchen43])

    // The explicit app did not replace the one this session last opened.
    await agent.tool('feedback', { text: 'The board scrolls sideways.' })
    let implicit = await letter(k, FEEDBACK, 'scrolls sideways')
    assertStringIncludes(implicit.body, `app ${kitchen43}/board`)

    // In another MCP session the space still rides along, and the letter carries no
    // link to a page nobody named.
    let issue = 'The sign-in code took four minutes to arrive.'
    let plain = await other.tool('feedback', { text: issue })
    assertStringIncludes(plain, issue)
    let second = await letter(k, FEEDBACK, 'four minutes')
    assertEquals(second.body.includes('/recipes/'), false)
    let reports = await meta(k).query(
      `.report&.created.by=${them.person}&?doc`,
    ) as unknown as {
      doc: { body: string }
      report: { app: unknown; version: unknown }
    }[]
    let noApp = reports.find((row) => row.doc.body.includes('four minutes'))!
    let board = reports.find((row) => row.doc.body.includes('sideways'))!
    assertStringIncludes(
      JSON.stringify(board.report.app),
      them.eids[`${kitchen43}/board`],
    )
    assertEquals(noApp.report.app, undefined)
    assertEquals(noApp.report.version, undefined)

    // A few an hour is plenty. The fourth is a pause, not a no: it says the
    // ones already sent are kept, and where to write if it cannot wait.
    let stopped = await assertRejects(
      () => agent.tool('feedback', { text: 'And again.' }),
      Error,
    )
    assertStringIncludes(stopped.message, 'kept and will be read')
    assertStringIncludes(stopped.message, 'hello@yaks.app')
    // Nothing was written for the one that was held.
    assertEquals(
      (await meta(k).query(`.report&.created.by=${them.person}`)).length,
      3,
    )
  } finally {
    await k.stop()
  }
})

// The funnel (T-33142): somebody invited into a space before they have ever
// signed in still gets a space of their own, and every tool that defaults to
// "theirs" aims at it. Belonging to the inviter's space is not having one —
// while it was, an invited person's first app_install aimed at the
// publisher's space and was refused there by the publisher's own app ceiling.
test('an invited person gets a space of their own', async () => {
  let k = await kernel()
  let published = unique('recipe-box')
  try {
    let jeff = await signIn(k)
    let his = connector(k, jeff.cookie)
    let mine = jeff.email.split('@')[0]
    await his.tool('app_new', {
      blank: true,
      slug: 'recipes',
      title: 'Recipes',
    })
    await his.tool('app_files', {
      app: 'recipes',
      op: 'write',
      path: 'index.html',
      content: '<h1>Recipes</h1>',
    })
    await his.tool('app_deploy', { app: 'recipes' })
    await his.tool('app_publish', { app: 'recipes', name: published })

    // Invited first, signed in after: the order a new person arrives in.
    let ana = `ana-${crypto.randomUUID().slice(0, 8)}@yaks.app`
    let hers = ana.split('@')[0]
    await his.tool('member_add', { email: ana, role: 'editor' })
    let her = await signIn(k, ana)
    await accepted(k, ana, her.cookie)
    let agent = connector(k, her.cookie)

    // She belongs to his and owns hers.
    let listed = await agent.tool('app_list')
    assertStringIncludes(listed, `${hers}.yaks.app`)
    assertStringIncludes(listed, `${mine}.yaks.app`)

    // Naming the app is still naming the space, so the app she was invited
    // to needs no address.
    assertStringIncludes(
      await agent.tool('app_files', { app: 'recipes', op: 'list' }),
      'index.html',
    )

    // And what she makes lands in hers.
    assertStringIncludes(
      await agent.tool('app_install', { name: published, as: 'cooking' }),
      `as ${hers}/cooking`,
    )
    assertStringIncludes(
      await agent.tool('app_new', {
        blank: true,
        slug: 'notes',
        title: 'Notes',
      }),
      `app ${hers}/notes `,
    )
  } finally {
    await k.stop()
  }
})

// A guest of one app (T-37615). The roster is read space-wide, so a seat is
// everything the space holds; naming the app on the invitation is the other
// rung — a grant on that app alone. What it proves is the "alone": the app she
// was invited to answers her as a member, the app beside it does not exist as
// far as she is concerned, and the file door is shut to her in both.
test(
  'a guest of one app holds that app and nothing else in the space',
  async () => {
    let k = await kernel()
    try {
      let jeff = await signIn(k)
      let his = connector(k, jeff.cookie)
      let mine = jeff.email.split('@')[0]
      let host = `${mine}.yaks.app`
      for (let slug of ['arena', 'ledger']) {
        await his.tool('app_new', {
          blank: true,
          slug,
          title: slug,
          access: 'private',
        })
        await his.tool('app_files', {
          app: slug,
          op: 'write',
          path: 'index.html',
          content: `<h1>${slug}</h1>`,
        })
        await his.tool('app_deploy', { app: slug })
      }

      let ana = `ana-${crypto.randomUUID().slice(0, 8)}@yaks.app`
      let said = await his.tool('member_add', {
        email: ana,
        app: 'arena',
        role: 'editor',
      })
      assertStringIncludes(said, `${mine}/arena`)
      assertStringIncludes(said, `nothing else in ${mine}`)
      let hers = await signIn(k, ana)
      await accepted(k, ana, hers.cookie)

      // The app she was invited to: its page, and its store, as a member has
      // them — a private app answers nobody else at all.
      assertEquals(
        (await k.at(host, '/arena/', { headers: { cookie: hers.cookie } }))
          .status,
        200,
      )
      let arena = client(k, host, 'arena', hers.cookie)
      await arena.applied({ entities: [{ doc: { title: 'her hero' } }] })
      assertEquals((await arena.get('.doc')).length, 1)

      // The app beside it is not hers, page or data: to her it is an address
      // with nothing at it, which is what private means to everybody else.
      let page = await k.at(host, '/ledger/', {
        headers: { cookie: hers.cookie },
      })
      assert(
        page.status == 404 || page.status == 303,
        `ledger page: ${page.status}`,
      )
      await page.body?.cancel()
      let read = await k.at(host, '/ledger/api/query?.doc', {
        headers: { cookie: hers.cookie },
      })
      assertEquals(read.status, 403)
      assertStringIncludes(await read.text(), 'not_a_reader')

      // And the file door is never widened: a guest writes the app's rows and
      // never its bytes, whatever level the invitation gave them.
      let wrote = await arena.put('/index.html', '<h1>mine now</h1>')
      assertEquals(wrote.status, 403)
      await wrote.body?.cancel()

      // She is on no roster, so her agent has no space of his to list — only
      // the one signing in gave her.
      let listed = await connector(k, hers.cookie).tool('app_list')
      assertEquals(listed.includes(`${mine}.yaks.app`), false)

      // Taken back, one app at a time.
      await his.tool('member_remove', { email: ana, app: 'arena' })
      let after = await k.at(host, '/arena/api/query?.doc', {
        headers: { cookie: hers.cookie },
      })
      assertEquals(after.status, 403)
      await after.body?.cancel()

      // And a member is never quietly demoted to a guest. Her first letter's
      // link is withdrawn by now, so the click is on the new one.
      let seen = letters(k, ana).length
      await his.tool('member_add', { email: ana, role: 'editor' })
      await accepted(k, ana, hers.cookie, seen)
      await his.tool('member_add', { email: ana, app: 'arena', role: 'viewer' })
      let sibling = await k.at(host, '/ledger/api/who', {
        headers: { cookie: hers.cookie },
      })
      assertEquals(sibling.status, 200)
      assertEquals((await sibling.json()).role, 'editor')
    } finally {
      await k.stop()
    }
  },
)

// Where a document goes (T-37616, #868fa3f25c answer 4). `memory_save` keeps
// the person's sentence and nothing else, and a NOTES.md is four kilobytes of
// house rules — so the overview an agent writes belongs in the app's own store,
// as the entity `doc` already is. This is the guide's own example, run: the
// section stops being true by failing here rather than by misleading somebody.
test('a project document is an entity, and search finds it', async () => {
  let k = await kernel()
  try {
    let jeff = await signIn(k)
    let agent = connector(k, jeff.cookie)
    await agent.tool('app_new', {
      blank: true,
      slug: 'idler-rpg',
      title: 'Idler',
    })
    await agent.tool('app_files', {
      app: 'idler-rpg',
      files: [{
        path: 'vocab.json',
        // A component of its own, with no properties at all: what tells the
        // documents from the app's data, which wears `doc` too.
        content: vocabFile({ note: {}, hero: { level: num } }),
      }],
    })
    await agent.tool('app_deploy', { app: 'idler-rpg' })
    // The app's data wears `doc` as well, so the reading list must not be it.
    await agent.tool('graph_apply', {
      app: 'idler-rpg',
      entities: [{
        entity: { eid: '$h' },
        doc: { title: 'Brakka the Bold' },
        hero: { level: 3 },
      }],
    })
    let write = (body: string) =>
      agent.tool('graph_apply', {
        app: 'idler-rpg',
        entities: [{
          entity: { eid: '$d' },
          alias: { name: 'combat' },
          note: {},
          doc: { title: 'Combat', body },
        }],
      })
    await write('# Combat\n\nA tick is ten seconds and a swing resolves once.')

    // Found by what it says, the moment it is written.
    let hits = (await agent.answer('search', { text: 'a swing resolves' })).rows
    assertEquals(hits.map((h) => (h.hit as Hit).title), ['Combat'])

    // And listed by what it IS, without the app's own rows in the way.
    let listed = JSON.parse(
      await agent.tool('graph_query', {
        app: 'idler-rpg',
        query: '.note&?doc',
      }),
    ) as { doc: { title: string } }[]
    assertEquals(listed.map((l) => l.doc.title), ['Combat'])

    // The name is the address: read back whole without a lookup, and a
    // rewrite under the same name patches it rather than leaving two.
    let shown = await agent.answer('graph_show', { ids: ['combat'] })
    assertStringIncludes(JSON.stringify(shown.rows), 'A tick is ten seconds')
    await write('# Combat\n\nA tick is five seconds now.')
    let again = (await agent.answer('graph_query', {
      app: 'idler-rpg',
      query: '.note&?doc',
    })).rows as unknown as { doc: { body: string } }[]
    assertEquals(again.length, 1)
    assertStringIncludes(again[0].doc.body, 'five seconds now')
  } finally {
    await k.stop()
  }
})

// The five things four separate builders each had to guess at (T-33145), each
// held here as well as written in the guide, so a guide sentence that stops
// being true fails rather than misleads: what a `time` property takes,
// filtering a property that holds an eid, what an unwritten property reads back
// as, and `task.status` before either mark.
test('the answers four builders had to guess at', async () => {
  let k = await kernel()
  try {
    let them = await signIn(k)
    let agent = connector(k, them.cookie)
    await agent.tool('app_new', {
      blank: true,
      slug: 'diary',
      title: 'Diary',
    })
    await agent.tool('app_files', {
      app: 'diary',
      op: 'write',
      path: 'vocab.json',
      content: vocabFile({
        dayline: {
          written: when,
          mood: txt,
          pages: num,
          aloud: { type: 'boolean' },
        },
      }),
    })
    await agent.tool('app_deploy', { app: 'diary' })
    let rows = async (filter: string) =>
      JSON.parse(
        await agent.tool('graph_query', { app: 'diary', filter }),
      ) as {
        entity: { eid: string }
        doc?: { title: string; body: string | null }
        dayline?: {
          written: string
          mood: string
          pages: number
          aloud: boolean
        }
        task?: { status: string; priority: number }
      }[]

    // A `time` property takes an ISO 8601 string with a zone, and gives it back
    // byte for byte. Noon UTC for a plain date is the trap: midnight renders
    // as the day before for anyone west of Greenwich.
    let written = await agent.tool('graph_apply', {
      app: 'diary',
      entities: [{
        entity: { eid: '$e' },
        doc: { title: 'Beans in' },
        dayline: { written: '2026-04-11T12:00:00.000Z' },
      }],
    })
    let entry = minted(written, '$e')
    let [one] = await rows('.dayline')
    assertEquals(one.dayline!.written, '2026-04-11T12:00:00.000Z')
    assertEquals(
      new Date(one.dayline!.written).toISOString().slice(0, 10),
      '2026-04-11',
    )
    // Filtering on it is the ordinary comparison.
    assertEquals((await rows('.dayline.written>=2026-04-01')).length, 1)
    assertEquals((await rows('.dayline.written>=2026-05-01')).length, 0)

    // A property nobody wrote is absent, both by value and by membership.
    assertEquals(
      [one.dayline!.mood, one.dayline!.pages, one.dayline!.aloud],
      [undefined, undefined, undefined],
    )
    assert(!('mood' in one.dayline!), 'an unwritten property is absent')
    assertEquals(one.doc, undefined) // not named by the filter
    // And the platform's own properties are no exception: a doc nobody titled
    // is absent, the same as any property nobody wrote.
    await agent.tool('graph_apply', {
      app: 'diary',
      entities: [{
        entity: { eid: '$grey' },
        dayline: { mood: 'grey' },
        doc: { body: 'Rain again.' },
      }],
    })
    let [untitled] = await rows('.dayline.mood=grey&?doc')
    assertEquals(untitled.doc!.title, undefined)
    assertEquals(untitled.dayline!.written, undefined)

    // A property that holds an eid is filtered by the eid, like any value —
    // `id=` addresses the row itself, which is a different question.
    await agent.tool('graph_apply', {
      app: 'diary',
      entities: [{
        entity: { eid: '$said' },
        comment: { target: entry },
        doc: { body: 'It rained.' },
      }],
    })
    let [said] = await rows(`.comment.target=${entry}`)
    assertEquals(said.entity.eid != entry, true)
    assertEquals((await rows(`.comment.target=${said.entity.eid}`)).length, 0)

    // `task.status` before either mark is `open` — the default, which the
    // two-marks sentence never named.
    await agent.tool('graph_apply', {
      app: 'diary',
      entities: [{ entity: { eid: entry }, task: {}, filed: { priority: 2 } }],
    })
    let [chore] = await rows('.task')
    assertEquals(chore.task!.status, 'open')
    assertEquals((await rows('.task.status=open')).length, 1)
  } finally {
    await k.stop()
  }
})
