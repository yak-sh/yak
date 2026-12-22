// The connector through the whole kernel (probe.ts `kernel`), by subject.
import { listable } from './shelf.ts'
import { test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import {
  accepted,
  connector,
  kernel,
  letter,
  letters,
  num,
  owned,
  txt,
  unique,
  vocabFile,
} from './probe.ts'
import { cards } from './testing.ts'
import { managePath } from '@yaks/platform/routes'

// Across spaces a word means what its space says (T-32728): one name, two
// vocabularies. A bundle merges by name only where the shapes agree, and
// otherwise the rows stay apart with the space named beside `kind`.
test('a word two spaces spell differently stays two words', async () => {
  let k = await kernel()
  try {
    let jeff = await k.account()
    let agent = connector(k, jeff.cookie)
    let made = async (
      space: string,
      slug: string,
      defs: Record<string, Record<string, unknown>>,
    ) => {
      await owned(k, jeff.person, space)
      await agent.tool('app_new', { blank: true, space, slug, title: slug })
      await agent.tool('app_files', {
        space,
        app: slug,
        op: 'write',
        path: 'vocab.json',
        content: vocabFile(defs),
      })
      await agent.tool('app_deploy', { space, app: slug })
    }
    let shelf = `shelf-${crypto.randomUUID().slice(0, 8)}`
    let stall = `stall-${crypto.randomUUID().slice(0, 8)}`
    // `book` agrees where both declare — `pages` is one space's alone, and a
    // vocabulary only ever grows. `note.body` does not: text here, number
    // there, so the name is two words.
    await made(shelf, 'reading', {
      book: { title: txt, pages: num },
      note: { body: txt },
    })
    await made(stall, 'catalog', {
      book: { title: txt },
      note: { body: num },
    })
    let piranesi = crypto.randomUUID()
    await agent.tool('graph_apply', {
      space: shelf,
      app: 'reading',
      entities: [{
        entity: { eid: piranesi },
        book: { title: 'Piranesi', pages: 245 },
        note: { body: 'lovely' },
      }],
    })
    await agent.tool('graph_apply', {
      space: stall,
      app: 'catalog',
      entities: [{
        entity: { eid: piranesi },
        book: { title: 'Piranesi' },
        note: { body: 3 },
      }],
    })
    let rows = async (filter: string) =>
      JSON.parse(await agent.tool('graph_query', { filter })) as {
        kind: string
        space?: string
        book?: { title?: string; pages?: number }
        note?: { body?: unknown }
      }[]
    // The shapes agree, so the name is one word and the answer is one bundle.
    let agreed = await rows('.book')
    assertEquals(agreed.length, 1)
    assertEquals(agreed[0].space, undefined)
    assertEquals(agreed[0].book!.pages, 245)
    // They do not agree, so the rows stay apart, each saying which space it
    // is answering for.
    let apart = await rows('.note')
    assertEquals(apart.length, 2)
    assertEquals(apart.map((r) => r.space!).sort(), [shelf, stall].sort())
    assertEquals(
      apart.map((r) => r.note!.body).sort(),
      ['lovely', 3].sort(),
    )
  } finally {
    await k.stop()
  }
})

// An app is a plugin (D-32318 §Nouns, T-32888): a deployed app is offered to
// every other space under a platform-wide name, that name is one app's — a
// second claim on it is refused in a sentence — and withdrawing the offer
// leaves the app, and everyone who took it, exactly as they were.
test('an app is published by name, and the name is one app', async () => {
  let k = await kernel()
  let recipes44 = unique('recipes44')
  let kitchen44 = unique('kitchen44')
  let box44 = unique('recipe-box44')
  let cards44 = unique('recipe-cards44')
  try {
    let jeff = await k.account()
    let mine = jeff.email.split('@')[0]
    let agent = connector(k, jeff.cookie)
    let made = async (space: string, slug: string) => {
      await agent.tool('app_new', {
        blank: true,
        space,
        slug,
        title: slug,
        access: 'public',
      })
      await agent.tool('app_files', {
        space,
        app: slug,
        op: 'write',
        path: 'index.html',
        content: `<h1>${slug}</h1>`,
      })
    }
    // The gallery is the whole run's: these are its lines naming this test's
    // own offers.
    let offered = async () =>
      (await agent.tool('app_published')).split('\n')
        .filter((l) =>
          [recipes44, box44, cards44].some((name) => l.startsWith(`- ${name} `))
        )
    assertEquals(await offered(), [])

    // An app that has never deployed serves nothing an installer could copy.
    await made(mine, recipes44)
    assertStringIncludes(
      (await assertRejects(
        () => agent.tool('app_publish', { space: mine, app: recipes44 }),
        Error,
      )).message,
      'has never been deployed',
    )
    await agent.tool('app_deploy', { space: mine, app: recipes44 })

    // Published under its own slug, at the version that is serving.
    let said = await agent.tool('app_publish', {
      space: mine,
      app: recipes44,
      about: 'Somewhere to keep recipes',
    })
    assertStringIncludes(said, `published ${recipes44} v1`)
    assertStringIncludes(said, 'Somewhere to keep recipes')
    assertStringIncludes(said, `app_install(name: '${recipes44}')`)
    // Its own page on yaks.app, which the answer names, opens it and offers a
    // copy to anyone, signed in or not.
    assertStringIncludes(said, `https://yaks.app/apps/${recipes44}`)
    let shown = await k.at('yaks.app', `/apps/${recipes44}`)
    assertEquals(shown.status, 200)
    let page = await shown.text()
    assertStringIncludes(page, 'Somewhere to keep recipes')
    assertStringIncludes(page, 'Open the app')
    assertStringIncludes(page, `action="/install?name=${recipes44}"`)
    // And the badge on the app itself opens that page (T-131901).
    let place = await k.dir.space(mine)
    let published = await k.dir.app(place!, recipes44)
    assertStringIncludes(
      await k.at(`${mine}.yaks.app`, `/${recipes44}/`).then((r) => r.text()),
      `data-yak-badge="https://yaks.app/apps/${recipes44}?app=${
        published!.eid
      }"`,
    )
    let listed = (await offered()).join('\n')
    assertStringIncludes(listed, `- ${recipes44} v1`)
    assertStringIncludes(listed, 'Somewhere to keep recipes')

    // A second space claiming the same name is refused, named with the app
    // that has it — and its own slug is free, so it offers under another.
    await owned(k, jeff.person, kitchen44)
    await made(kitchen44, recipes44)
    await agent.tool('app_deploy', { space: kitchen44, app: recipes44 })
    assertStringIncludes(
      (await assertRejects(
        () => agent.tool('app_publish', { space: kitchen44, app: recipes44 }),
        Error,
      )).message,
      `${recipes44} is published by`,
    )
    await agent.tool('app_publish', {
      space: kitchen44,
      app: recipes44,
      name: box44,
    })
    assertEquals((await offered()).length, 2)

    // A deploy does not move the offer: publishing is the owner's act and
    // pins what strangers install. Silence about that is what left the
    // guestbook offering v1 while v2 served (T-33146), so the deploy that
    // leaves the offer trailing says so at the door.
    let bumped = await agent.tool('app_deploy', {
      space: mine,
      app: recipes44,
    })
    assertStringIncludes(bumped, `offered as ${recipes44} is still v1`)
    assertStringIncludes(bumped, 'app_publish again to offer this one')
    assertStringIncludes((await offered()).join('\n'), `- ${recipes44} v1`)
    // And app_versions marks which one is on offer beside which is live.
    let marks = await agent.tool('app_versions', {
      space: mine,
      app: recipes44,
    })
    assertStringIncludes(marks, '- v2 (live)')
    assertStringIncludes(marks, '- v1 (offered)')

    // Publishing the same app again is not a second offer: it moves the
    // version on the one that stands, and keeps the line already said.
    assertStringIncludes(
      await agent.tool('app_publish', { space: mine, app: recipes44 }),
      `published ${recipes44} v2`,
    )
    assertStringIncludes(
      await agent.tool('app_versions', { space: mine, app: recipes44 }),
      '- v2 (live) (offered)',
    )
    let again = await offered()
    assertStringIncludes(again.join('\n'), `- ${recipes44} v2`)
    assertStringIncludes(again.join('\n'), 'Somewhere to keep recipes')
    assertEquals(again.length, 2)

    // A name is claimed once (T-32908, C-32905 item 4). The kitchen app is
    // offered as `recipe-box`, which is not its slug: republishing it with no
    // name keeps that name and says so. Before this it silently renamed the
    // offer to the app's slug, and everyone told to install `recipe-box`
    // found nothing.
    await agent.tool('app_deploy', { space: kitchen44, app: recipes44 })
    assertStringIncludes(
      await agent.tool('app_publish', { space: kitchen44, app: recipes44 }),
      `published ${box44} v2`,
    )
    let kept = await offered()
    assertStringIncludes(kept.join('\n'), `- ${box44} v2`)
    assertEquals(kept.length, 2)

    // Moving it takes an explicit name, and the answer says what the old one
    // is worth now.
    let renamed = await agent.tool('app_publish', {
      space: kitchen44,
      app: recipes44,
      name: cards44,
    })
    assertStringIncludes(renamed, `published ${cards44} v2`)
    assertStringIncludes(renamed, `it was offered as ${box44}`)
    assertStringIncludes(renamed, 'no longer resolves')
    let moved = (await offered()).join('\n')
    assertStringIncludes(moved, `- ${cards44} v2`)
    assertEquals(moved.includes(box44), false)
    assertStringIncludes(
      (await assertRejects(
        () => agent.tool('app_install', { space: mine, name: box44 }),
        Error,
      )).message,
      `nothing is published as ${box44}`,
    )

    // Only an owner may: an editor writes the app's files and does not hand
    // its code to strangers.
    let ann = await k.account(
      `ann-${crypto.randomUUID().slice(0, 8)}@yaks.app`,
    )
    await agent.tool('member_add', {
      space: mine,
      email: ann.email,
      role: 'editor',
    })
    await accepted(k, ann.email, ann.cookie)
    assertStringIncludes(
      (await assertRejects(
        () =>
          connector(k, ann.cookie).tool('app_publish', {
            space: mine,
            app: recipes44,
          }),
        Error,
      )).message,
      'not an owner of',
    )

    // Withdrawn: the app stands, the name is free again, the offer is gone.
    assertStringIncludes(
      await agent.tool('app_unpublish', { space: mine, app: recipes44 }),
      'no longer offered',
    )
    // Its page goes with the offer.
    let gone = await k.at('yaks.app', `/apps/${recipes44}`)
    assertEquals(gone.status, 404)
    await gone.body?.cancel()
    let left = await offered()
    assertEquals(left.length, 1)
    assertStringIncludes(left[0], cards44)
    assertStringIncludes(
      (await assertRejects(
        () => agent.tool('app_unpublish', { space: mine, app: recipes44 }),
        Error,
      )).message,
      'is not published',
    )
    // And the app itself is untouched: it serves what it always did.
    assertStringIncludes(
      await agent.tool('app_files', {
        space: mine,
        app: recipes44,
        op: 'read',
        path: 'index.html',
      }),
      `<h1>${recipes44}</h1>`,
    )
  } finally {
    await k.stop()
  }
})

// T-6348: a review link decides only the submission and version it put in
// front of the platform's owner, once, and only while he still is one. A link
// to a submission since replaced, or to a version since republished, changes
// nothing; the page offers the one waiting now instead.
test('a gallery review link decides only its own submission', async () => {
  let k = await kernel()
  let seat = crypto.randomUUID()
  let platform = (await k.dir.platform())!.eid
  let role = (r: 'owner' | 'editor') =>
    k.dir.stamp({
      entities: [{
        entity: { eid: seat },
        member: { space: platform, person: jeff.person, role: r },
      }],
    }, { 'x-yak-person': k.owner.person, 'x-yak-role': 'owner' })
  let jeff = await k.account()
  try {
    await role('owner')
    let agent = connector(k, jeff.cookie)
    let mine = jeff.email.split('@')[0]
    let them = { cookie: jeff.cookie }
    let made = async (slug: string, title: string) => {
      await agent.tool('app_new', {
        blank: true,
        slug,
        title,
        access: 'public',
      })
      await deployed(slug, 'v1')
      await agent.tool('app_publish', {
        space: mine,
        app: slug,
        name: unique(slug),
        about: title,
        gallery: true,
      })
    }
    let deployed = async (slug: string, words: string) => {
      await agent.tool('app_files', {
        space: mine,
        app: slug,
        op: 'write',
        path: 'index.html',
        content:
          `<meta property="og:image" content="card.png"><h1>${words}</h1>`,
      })
      await agent.tool('app_deploy', { space: mine, app: slug })
    }
    let links = async (title: string, after = 0) =>
      [
        ...(await letter(k, 'hello@yaks.app', title, after)).body.matchAll(
          /https:\/\/yaks\.app\/gallery\/review\?t=([^\s]+)/g,
        ),
      ].map((m) => decodeURIComponent(m[1]))
    let open = async (t: string, cookie = them) => {
      let r = await k.at(
        'yaks.app',
        `/gallery/review?t=${encodeURIComponent(t)}`,
        {
          headers: cookie,
        },
      )
      return { status: r.status, html: await r.text() }
    }
    let press = async (t: string, cookie = them) => {
      let r = await k.at('yaks.app', '/gallery/review', {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          ...cookie,
        },
        body: new URLSearchParams({ t }).toString(),
        redirect: 'manual',
      })
      return { status: r.status, html: await r.text() }
    }
    let form = (html: string) =>
      parseHTML(html).document.querySelector('input[name=t]')!
        .getAttribute('value')!
    let gallery = async (slug: string) =>
      (await k.dir.offers()).find(({ app }) => app.slug == slug)!.app.gallery

    // A version republished while it waits: the old link decides nothing and
    // shows the version waiting now, whose own confirmation then decides it.
    await made('menu', 'Menu card')
    let [yes] = await links('Menu card')
    await deployed('menu', 'v2')
    assertStringIncludes(
      await agent.tool('app_publish', { space: mine, app: 'menu' }),
      'v2',
    )
    let stale = await press(yes)
    assertEquals(stale.status, 409)
    assertStringIncludes(stale.html, 'version 2')
    assertEquals((await gallery('menu'))?.listedAt, '')
    let shown = await open(yes)
    assertEquals(shown.status, 200)
    assertStringIncludes(shown.html, 'version 2')
    assertEquals((await press(form(shown.html))).status, 200)
    assert((await gallery('menu'))?.listedAt)
    await agent.tool('app_set', { space: mine, app: 'menu', gallery: false })

    // Two presses at once, yes and no: one decision is written, and the other
    // press is told what stands.
    let sent = letters(k, 'hello@yaks.app').length
    await made('notes', 'Note pad')
    let [list, decline] = await links('Note pad', sent)
    let both = await Promise.all([press(list), press(decline)])
    assertEquals(both.map((r) => r.status).sort(), [200, 409])
    let first = await gallery('notes')
    assertEquals(
      first?.decision,
      both[0].status == 200 ? 'approved' : 'declined',
    )

    // Asked again after that: the first letter's links are for a request
    // already answered, and change nothing; the new letter's links decide.
    await agent.tool('app_set', { space: mine, app: 'notes', gallery: false })
    sent = letters(k, 'hello@yaks.app').length
    await agent.tool('app_set', { space: mine, app: 'notes', gallery: true })
    let [again] = await links('Note pad', sent)
    for (let old of [list, decline]) {
      let r = await press(old)
      assertEquals(r.status, 409)
      assertStringIncludes(r.html, 'earlier request')
    }
    assertEquals((await gallery('notes'))?.listedAt, '')
    assert((await gallery('notes'))?.askedAt)

    // Drawn for an owner, pressed by somebody who is no longer one: refused.
    let drawn = await open(again)
    assertEquals(drawn.status, 200)
    await role('editor')
    assertEquals((await press(form(drawn.html))).status, 403)
    assertEquals((await gallery('notes'))?.listedAt, '')
  } finally {
    await k.dir.stamp({ entities: [{ entity: { eid: seat }, member: null }] }, {
      'x-yak-person': k.owner.person,
      'x-yak-role': 'owner',
    }).catch(() => {})
    await k.stop()
  }
})

// The whole of T-34475: an owner asks for the gallery, a letter to the
// platform's owner carries the decision, and the app is on the public page —
// and in a stranger's search — only after an admin approves it through the web
// or agent door (gallery.ts). Then the two ways off it: withdrawing, which
// clears the word, and the trash, which writes nothing and gives the listing
// back on a restore. Last, the admin skipping review, with no letter at all.
test('an app reaches the gallery only when yaks.app says yes', async () => {
  let k = await kernel()
  let published = unique('recipes')
  let draft = unique('draft')
  try {
    let jeff = await k.account()
    let agent = connector(k, jeff.cookie)
    let mine = jeff.email.split('@')[0]
    await agent.tool('app_new', {
      blank: true,
      slug: 'recipes',
      title: 'Recipe box',
      access: 'public',
    })
    await agent.tool('app_files', {
      space: mine,
      app: 'recipes',
      op: 'write',
      path: 'index.html',
      content:
        '<meta property="og:image" content="card.png"><h1>Recipe box</h1>',
    })
    await agent.tool('app_deploy', { space: mine, app: 'recipes' })

    // The ask: published, and put forward. Nothing is on the page yet, and the
    // answer says exactly that rather than implying it landed.
    let said = await agent.tool('app_publish', {
      space: mine,
      app: 'recipes',
      name: published,
      about: 'Somewhere to keep recipes',
      gallery: true,
    })
    assertStringIncludes(said, `published ${published} v1`)
    let empty = await k.at('yaks.app', '/gallery')
    assertEquals(cards(await empty.text()), 0)
    let home = () => k.at('yaks.app', '/').then((r) => r.text())
    let demos = (html: string) =>
      [...parseHTML(html).document.querySelectorAll('a[href]')]
        .map((link) => link.getAttribute('href')!)
        .filter((href) => href.startsWith('https://yourname.yaks.app/'))
    let before = demos(await home())
    assert(before.length > 0, 'the homepage links to its demos')

    // Somebody else's app: the ask goes to the platform's agents for a code
    // review, and nothing reaches the platform's owner until one is recorded.
    let address = `https://${mine}.yaks.app/recipes/`
    let owed = () =>
      letters(k, 'hello@yaks.app').filter((l) => l.body.includes(address))
    let asked = await letter(k, 'hello@bot.yak.sh', 'Recipe box')
    assertStringIncludes(
      asked.body,
      `yak admin gallery ${mine}/recipes code-review`,
    )
    let submitted = (l: { body: string }) => l.body.includes(address)
    let ask = { space: mine, app: 'recipes', gallery: true }
    let again = await agent.tool('app_set', ask)
    let waiting = /already waiting for review since (\S+)/.exec(again)?.[0]
    assert(waiting)
    assertStringIncludes(
      await agent.tool('app_publish', {
        ...ask,
        name: published,
        about: 'Somewhere to keep recipes',
      }),
      waiting,
    )
    await k.settled()
    assertEquals(letters(k, 'hello@bot.yak.sh').filter(submitted).length, 1)
    assertEquals(owed().length, 0)
    let reviewer = connector(k, k.owner.cookie)
    let subject = { space: mine, app: 'recipes' }
    let submissionFrom = (body: string) => {
      let [, eid, asked, version] = /Gallery submission: \S+ (\S+) (\S+) v(\d+)/
        .exec(body)!
      return { eid, asked, version: Number(version) }
    }
    let old = submissionFrom(asked.body)
    await agent.tool('app_files', {
      ...subject,
      path: 'index.html',
      content:
        '<meta property="og:image" content="card.png"><h1>Second release</h1>',
    })
    await agent.tool('app_deploy', subject)
    // Deploying does not change what the existing submission asks to review.
    let files = { ...subject, op: 'read', paths: ['index.html'] }
    let original = await reviewer.tool('app_files', {
      ...files,
      submission: old,
    })
    assertStringIncludes(original, '<h1>Recipe box</h1>')
    assert(!original.includes('Second release'))
    await agent.tool('app_publish', subject)
    await k.settled()
    let candidates = letters(k, 'hello@bot.yak.sh').filter(submitted)
    assertEquals(candidates.length, 2)
    let current = submissionFrom(
      candidates.find((l) => l.body.includes(' v2'))!.body,
    )
    assertEquals(current.version, 2)
    assert(current.asked != old.asked)
    await assertRejects(
      () => reviewer.tool('app_files', { ...files, submission: old }),
      Error,
      'replaced by a newer one',
    )
    await assertRejects(
      () =>
        reviewer.tool('app_files', {
          ...files,
          submission: current,
          op: 'write',
        }),
      Error,
      'list or text read only',
    )
    assertStringIncludes(
      await reviewer.tool('app_files', { ...files, submission: current }),
      '<h1>Second release</h1>',
    )
    let code = {
      app: `${mine}/recipes`,
      verdict: 'approve',
      findings: 'Keeps recipes in its own store and calls nothing out.',
    }
    await assertRejects(
      () => agent.tool('gallery_code_review', code),
      Error,
      'platform admin',
    )
    // The admin reads a stranger's files for it.
    assertStringIncludes(
      await reviewer.tool('app_files', {
        space: mine,
        app: 'recipes',
        op: 'list',
      }),
      'index.html',
    )
    await assertRejects(
      () => reviewer.tool('gallery_code_review', { ...code, submission: old }),
      Error,
      'replaced by a newer one',
    )
    assertStringIncludes(
      await reviewer.tool('gallery_code_review', {
        ...code,
        submission: current,
      }),
      'code review recorded',
    )

    assertStringIncludes(
      await reviewer.tool('gallery_code_review', {
        ...code,
        submission: current,
      }),
      'already recorded',
    )

    // The letter, at the platform's own mailbox, carrying the code review and
    // both answers.
    let post = await letter(k, 'hello@yaks.app', 'Recipe box')
    assertEquals(owed().length, 1)
    assertStringIncludes(post.body, 'An agent reviewed its code: approve')
    assertStringIncludes(post.body, code.findings)
    assertStringIncludes(post.body, `https://${mine}.yaks.app/recipes/`)
    assertStringIncludes(post.body, 'Somewhere to keep recipes')
    let [yes, no] = [
      ...post.body.matchAll(
        /https:\/\/yaks\.app(\/gallery\/review\?t=[^\s]+)/g,
      ),
    ]
      .map((m) => m[1])
    assert(yes && no, 'the letter carries two links')

    // The GET only ever draws: a mail client that fetches every link in a
    // letter must not be able to list an app by doing its job. And it draws
    // only for the platform's admin, signed in: the letter lands where agents
    // read mail, so the link alone answers nothing.
    let admin = { cookie: k.owner.cookie }
    let drawn = await k.at('yaks.app', yes, { headers: admin })
    assertEquals(drawn.status, 200)
    assert(
      parseHTML(await drawn.text()).document.querySelector('form[method=post]'),
    )
    let token = new URLSearchParams(yes.split('?')[1]).get('t')!
    let answer = (headers: Record<string, string>) =>
      k.at('yaks.app', '/gallery/review', {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          ...headers,
        },
        body: new URLSearchParams({ t: token }).toString(),
        redirect: 'manual',
      })
    let signedOut = await answer({})
    assertEquals(signedOut.status, 302)
    assertStringIncludes(signedOut.headers.get('location')!, '/login?return=')
    await signedOut.body?.cancel()
    let maker = await answer({ cookie: jeff.cookie })
    assertEquals(maker.status, 403)
    await maker.body?.cancel()
    assertEquals(
      cards(await k.at('yaks.app', '/gallery').then((r) => r.text())),
      0,
    )

    // The POST acts. Now it is on the page, with its own share card and the
    // line that gives somebody their own copy.
    let ok = await answer(admin)
    assertEquals(ok.status, 200)
    await ok.body?.cancel()
    let page = await k.at('yaks.app', '/gallery').then((r) => r.text())
    assertEquals(cards(page), 1)
    assertStringIncludes(page, 'Recipe box')
    assertStringIncludes(page, 'Somewhere to keep recipes')
    assertStringIncludes(page, `https://${mine}.yaks.app/recipes/`)
    // An agent with the admin credential decides through the same review.
    let review = {
      app: `${mine}/recipes`,
      decision: 'approve',
      by: crypto.randomUUID(),
      via: crypto.randomUUID(),
      reason: 'The app works and its listing is clear',
    }
    await assertRejects(
      () => agent.tool('gallery_review', review),
      Error,
      'platform admin',
    )
    assertStringIncludes(
      await reviewer.tool('gallery_review', review),
      'listed in the gallery',
    )
    let rows = await reviewer.call('tools/call', {
      name: 'graph_query',
      arguments: {
        app: 'yak/platform',
        q: `.app.slug=recipes&.gallery.by=${review.by}&?gallery&?updated`,
      },
    })
    let row = rows.structuredContent.result[0]
    let record = row?.gallery
    assertEquals(row?.updated.by, review.by)
    assertEquals(row?.updated.via, review.via)
    assertEquals(record?.by, review.by)
    assertEquals(record?.via, review.via)
    assertEquals(record?.decision, 'approved')
    assertEquals(record?.reason, review.reason)
    // The app's own og:image, read off the bytes we hold and resolved against
    // its address — never against ours. The page names the card's address,
    // which answers where the picture is.
    let card = /https:\/\/yaks\.app(\/gallery\/image\/[^/"]+\/card)"/
      .exec(page)![1]
    let carded = await k.at('yaks.app', card)
    assertEquals(
      [carded.status, carded.headers.get('location')],
      [302, `https://${mine}.yaks.app/recipes/card.png`],
    )
    let upload = await k.at(`${mine}.yaks.app`, '/recipes/api/blob', {
      method: 'POST',
      headers: { cookie: jeff.cookie, 'content-type': 'image/png' },
      body: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    })
    assertEquals(upload.status, 200)
    let { eid: image, attachment, url } = await upload.json() as Record<
      string,
      string
    >
    // The attachment the upload answers beside the eid is a row, not the
    // image; the url it answers names the image as its eid does.
    let shot = (screenshot: string) =>
      agent.tool('app_set', { space: mine, app: 'recipes', screenshot })
    assertStringIncludes(
      (await assertRejects(() => shot(attachment), Error)).message,
      'not the attachment it answered beside it',
    )
    await shot(`https://${mine}.yaks.app${url}`)
    page = await k.at('yaks.app', '/gallery').then((r) => r.text())
    let pictured = page.match(/https:\/\/yaks\.app(\/gallery\/image\/[^"]+)"/)
      ?.[1]
    assertEquals(pictured?.endsWith(`/${image}`), true)
    let served = await k.at('yaks.app', pictured!)
    assertEquals(served.status, 200)
    await served.body?.cancel()
    assertEquals(page.includes('/recipes/card.png'), false)
    assertStringIncludes(
      (await assertRejects(
        () =>
          agent.tool('app_set', {
            space: mine,
            app: 'recipes',
            screenshot: '',
          }),
        Error,
      )).message,
      'withdraw the gallery listing',
    )
    // Gallery approval does not replace the chosen demos on the home page.
    let after = await home()
    assertEquals(demos(after), before)
    assertEquals(after.includes('Somewhere to keep recipes'), false)

    // A stranger finds it: no cookie, no bearer, the same answer with the
    // install line on it.
    let found = await connector(k, undefined, undefined, '/mcp?auth=mixed')
      .tool('gallery_search', { words: 'recipes' })
    assertStringIncludes(found, 'Recipe box — Somewhere to keep recipes')
    assertStringIncludes(found, `app_install(name: '${published}')`)
    // Words in neither the name nor the line find nothing.
    assertStringIncludes(
      await connector(k, undefined, undefined, '/mcp?auth=mixed').tool(
        'gallery_search',
        { words: 'spreadsheet' },
      ),
      'nothing in the gallery answers',
    )
    // And the owner's Apps page says where it stands.
    let space = await k.at('yaks.app', managePath('apps', mine), {
      headers: { cookie: jeff.cookie },
    }).then((r) => r.text())
    assertStringIncludes(space, 'in the gallery')

    // The trash writes nothing: the listing and the offer simply stop being
    // drawn, and a restore gives both back with nobody asked twice.
    let offers = () =>
      connector(k, undefined, undefined, '/mcp?auth=mixed').tool(
        'app_published',
        { words: `${published} v` },
      )
    await agent.tool('app_delete', { space: mine, app: 'recipes' })
    assertEquals(
      cards(await k.at('yaks.app', '/gallery').then((r) => r.text())),
      0,
    )
    assertStringIncludes(await offers(), 'nothing published says')
    assertStringIncludes(
      (await assertRejects(
        () => agent.tool('app_install', { space: mine, name: published }),
        Error,
      )).message,
      `nothing is published as ${published}`,
    )
    await agent.tool('app_restore', { space: mine, app: 'recipes' })
    assertStringIncludes(
      await k.at('yaks.app', '/gallery').then((r) => r.text()),
      'Recipe box',
    )
    assertStringIncludes(await offers(), `- ${published} v`)

    // Withdrawing is the other direction, and it clears the word: the app is
    // off the page, and putting it back asks yaks.app once more.
    assertStringIncludes(
      await agent.tool('app_unpublish', { space: mine, app: 'recipes' }),
      'off the gallery',
    )
    assertEquals(
      cards(await k.at('yaks.app', '/gallery').then((r) => r.text())),
      0,
    )
    assertStringIncludes(
      await connector(k, undefined, undefined, '/mcp?auth=mixed').tool(
        'gallery_search',
        { words: 'recipes' },
      ),
      'nothing in the gallery answers',
    )
    // The link out of the old letter is worth nothing now: there is no offer
    // to list, and it says so rather than stamping a row nothing points at.
    let stale = await k.at('yaks.app', yes, { headers: admin })
    assertEquals(stale.status, 409)
    assertStringIncludes(await stale.text(), 'The app is no longer available.')

    // Asked again, and declined this time: the ask is cleared and nothing is
    // shown.
    await agent.tool('app_publish', {
      space: mine,
      app: 'recipes',
      name: published,
    })
    let sentBefore = letters(k, 'hello@bot.yak.sh').filter(submitted).length
    let replies = await Promise.all([
      agent.tool('app_set', ask),
      agent.tool('app_set', ask),
    ])
    assertEquals(
      replies.filter((s) => s.includes('awaiting gallery review')).length,
      1,
    )
    assertEquals(
      replies.filter((s) => s.includes('already waiting for review since'))
        .length,
      1,
    )
    await k.settled()
    assertEquals(
      letters(k, 'hello@bot.yak.sh').filter(submitted).length,
      sentBefore + 1,
    )
    await reviewer.tool('gallery_review', {
      ...review,
      decision: 'decline',
      reason: 'The listing needs revision',
    })
    assertEquals(
      cards(await k.at('yaks.app', '/gallery').then((r) => r.text())),
      0,
    )
    // Skipping review is the platform admin's alone. It lists the app at once,
    // sends nobody a letter, and records whoever the admin names as asking.
    let skip = { space: mine, app: 'recipes', gallery: true, review: false }
    await assertRejects(
      () => agent.tool('app_set', skip),
      Error,
      'only the platform admin',
    )
    let sent = letters(k, 'hello@yaks.app').length
    let via = crypto.randomUUID()
    assertStringIncludes(
      await reviewer.tool('app_set', { ...skip, by: jeff.email, via }),
      'listed in the gallery',
    )
    assertEquals(
      cards(await k.at('yaks.app', '/gallery').then((r) => r.text())),
      1,
    )
    assertEquals(letters(k, 'hello@yaks.app').length, sent)
    let skipped = (await reviewer.call('tools/call', {
      name: 'graph_query',
      arguments: { app: 'yak/platform', q: `.gallery.via=${via}&?gallery` },
    })).structuredContent.result[0]?.gallery
    let person = (await reviewer.call('tools/call', {
      name: 'graph_query',
      arguments: {
        app: 'yak/platform',
        q: `.person&.email.address=${jeff.email}`,
      },
    })).structuredContent.result[0]?.entity.eid
    assertEquals(skipped?.by.eid, person)
    assertEquals(skipped?.decision, 'approved')
    await agent.tool('app_set', {
      space: mine,
      app: 'recipes',
      gallery: false,
    })
    // An app that was never published cannot be shown: the gallery is what a
    // person can install.
    await agent.tool('app_new', {
      blank: true,
      slug: 'draft',
      title: 'Draft',
    })
    assertStringIncludes(
      (await assertRejects(
        () =>
          agent.tool('app_set', { space: mine, app: 'draft', gallery: true }),
        Error,
      )).message,
      'is not published',
    )
    await agent.tool('app_files', {
      space: mine,
      app: 'draft',
      path: 'index.html',
      content: '<h1>No picture</h1>',
    })
    await agent.tool('app_deploy', { space: mine, app: 'draft' })
    let partial = await agent.tool('app_publish', {
      space: mine,
      app: 'draft',
      name: draft,
      gallery: true,
    })
    assertStringIncludes(partial, `published ${draft} v1`)
    assertStringIncludes(partial, 'needs a screenshot before gallery review')
    assertStringIncludes(partial, 'app_set')
    let offered = (await k.dir.offered(draft))!.app
    assertEquals(offered.published?.version, 1)
    assertEquals(offered.gallery, null)

    // An app of the platform's own people (an owner of the meta space owns its
    // space) asks the platform's owner at once: no code review comes first.
    let ours = unique('ours')
    await reviewer.tool('app_new', {
      blank: true,
      slug: ours,
      title: 'Our own',
    })
    await reviewer.tool('app_files', {
      app: ours,
      op: 'write',
      path: 'index.html',
      content: '<meta property="og:image" content="card.png"><h1>Ours</h1>',
    })
    await reviewer.tool('app_deploy', { app: ours })
    await reviewer.tool('app_publish', {
      app: ours,
      name: ours,
      about: 'One of ours',
      gallery: true,
    })
    let direct = await letter(k, 'hello@yaks.app', 'Our own')
    assertStringIncludes(direct.body, `/${ours}/`)
    assertEquals(direct.body.includes('reviewed its code'), false)
    assertEquals(
      letters(k, 'hello@bot.yak.sh').some((l) => l.body.includes(`/${ours}/`)),
      false,
    )
    let ourSpace = direct.body.match(/https:\/\/([^.]+)\.yaks\.app\//)![1]
    assertStringIncludes(
      (await assertRejects(
        () =>
          reviewer.tool('gallery_code_review', {
            ...code,
            app: `${ourSpace}/${ours}`,
          }),
        Error,
      )).message,
      'one of ours',
    )
    await reviewer.tool('app_set', { app: ours, gallery: false })
  } finally {
    await k.stop()
  }
})

// The whole of T-32889: an installed app is an ordinary app in the
// installer's space — its own store, its own address, its own data from the
// first byte — pinned to the version it took, so the publisher's next version
// arrives only when the installer asks for it. An update keeps their data: a
// vocabulary that only grew is grafted, one that conflicts is refused with
// the deploy's own sentence (T-32728) and nothing moves.
test('an installed app is the installer own copy, data and all', async () => {
  let k = await kernel()
  let published = unique('tally')
  try {
    let jeff = await k.account()
    let his = connector(k, jeff.cookie)
    let write =
      (agent: ReturnType<typeof connector>, app: string) =>
      (path: string, content: string) =>
        agent.tool('app_files', { app, op: 'write', path, content })
    let mine = write(his, 'tally')
    await his.tool('app_new', {
      blank: true,
      slug: 'tally',
      title: 'Tally',
      access: 'public',
    })
    await mine('index.html', '<h1>Tally v1</h1>')
    await mine('vocab.json', vocabFile({ vote: { who: txt, pick: txt } }))
    await his.tool('app_deploy', { app: 'tally' })
    // A key it calls out with, through an integration of this run's own.
    let ballots = unique('ballots'), boards = unique('boards')
    await his.tool('connection_need', {
      app: 'tally',
      integration: ballots,
      hosts: ['api.ballots.example'],
      binding: 'BALLOTS',
    })
    await his.tool('app_publish', {
      app: 'tally',
      name: published,
      about: 'Count the votes',
    })
    let votes = (agent: ReturnType<typeof connector>) => async () =>
      (JSON.parse(
        await agent.tool('graph_query', { app: 'tally', filter: '.vote' }),
      ) as { vote: { who: string; pick?: string } }[])
        .map((r) => r.vote.who).sort()
    let cast = (agent: ReturnType<typeof connector>, who: string) =>
      agent.tool('graph_apply', {
        app: 'tally',
        entities: [{ entity: { eid: '$v' }, vote: { who, pick: 'blue' } }],
      })
    await cast(his, 'jeff')

    // A second person, in their own space, takes it.
    let ann = await k.account(
      `ann-${crypto.randomUUID().slice(0, 8)}@yaks.app`,
    )
    let hers = connector(k, ann.cookie)
    let space = ann.email.split('@')[0]
    assertStringIncludes(await hers.tool('app_published'), `- ${published} v1`)
    let took = await hers.tool('app_install', { name: published })
    assertStringIncludes(
      took,
      `installed ${published} v1 as ` + space + '/tally',
    )
    assertStringIncludes(took, `https://${space}.yaks.app/tally/`)
    assertStringIncludes(took, '2 files')
    assertStringIncludes(took, 'components: vote')
    // The copy asks her space for the key the app uses, by the same name, for
    // her to connect her own (T-132638).
    assertStringIncludes(took, `asks for ${ballots}: the person pastes`)
    // What her space asks for, by integration, as connection_list names each.
    let asked = async () =>
      (await hers.tool('connection_list', {})).match(/^\S+(?= \()/gm)?.sort()
    assertEquals(await asked(), [ballots])
    assertStringIncludes(
      await hers.tool('connection_list', {}),
      ': unconnected; tally reads it as env.BALLOTS (a sentinel)',
    )

    // The code came; the data did not. Her store is empty and her page is
    // the one that was published.
    assertEquals(await votes(hers)(), [])
    assertStringIncludes(
      await hers.tool('app_files', {
        app: 'tally',
        op: 'read',
        path: 'index.html',
      }),
      '<h1>Tally v1</h1>',
    )
    // And it serves at her address, out of her own app.
    let page = await k.at(`${space}.yaks.app`, '/tally/')
    assertEquals(page.status, 200)
    assertStringIncludes(await page.text(), '<h1>Tally v1</h1>')

    // Both write, and neither sees the other: two stores, one code.
    await cast(hers, 'ann')
    assertEquals(await votes(his)(), ['jeff'])
    assertEquals(await votes(hers)(), ['ann'])

    // A second version, published. Nothing of hers moves until she asks.
    await mine('index.html', '<h1>Tally v2</h1>')
    await mine(
      'vocab.json',
      vocabFile({ vote: { who: txt, pick: txt, at: txt } }),
    )
    await his.tool('app_deploy', { app: 'tally' })
    await his.tool('connection_need', {
      app: 'tally',
      integration: boards,
      hosts: ['api.boards.example'],
    })
    await his.tool('app_publish', { app: 'tally' })
    assertStringIncludes(
      await hers.tool('app_files', {
        app: 'tally',
        op: 'read',
        path: 'index.html',
      }),
      '<h1>Tally v1</h1>',
    )

    // Asked for: the code moves, the data stays, the word grows.
    let moved = await hers.tool('app_update', { app: 'tally' })
    assertStringIncludes(moved, 'updated ' + space + '/tally from v1 to v2')
    assertStringIncludes(moved, 'everything it had saved is still there')
    assertStringIncludes(moved, 'added: vote.at')
    // And the copy asks for the key the new version gained, once.
    assertStringIncludes(moved, `asks for ${boards}: the person pastes`)
    assertEquals(await asked(), [ballots, boards].sort())
    assertEquals(await votes(hers)(), ['ann'])
    assertStringIncludes(
      await hers.tool('app_files', {
        app: 'tally',
        op: 'read',
        path: 'index.html',
      }),
      '<h1>Tally v2</h1>',
    )
    // The grown property is writable in her store, on the row she already had.
    await hers.tool('graph_apply', {
      app: 'tally',
      entities: [{
        entity: { eid: '$v' },
        vote: { who: 'ann2', pick: 'red', at: 'today' },
      }],
    })
    assertEquals(await votes(hers)(), ['ann', 'ann2'])
    // Twice is not twice: the pin is already there.
    assertStringIncludes(
      await hers.tool('app_update', { app: 'tally' }),
      'is already at v2',
    )

    // A conflict: her copy declared a property of its own, and the publisher's
    // next version declares the same one differently. The update is refused
    // with the deploy's own sentence, and not a byte of her app moves.
    await write(hers, 'tally')(
      'vocab.json',
      vocabFile({ vote: { who: txt, pick: txt, at: txt, count: num } }),
    )
    await hers.tool('app_deploy', { app: 'tally' })
    await mine(
      'vocab.json',
      vocabFile({ vote: { who: txt, pick: txt, at: txt, count: txt } }),
    )
    await mine('index.html', '<h1>Tally v3</h1>')
    await his.tool('app_deploy', { app: 'tally' })
    await his.tool('app_publish', { app: 'tally' })
    assertStringIncludes(
      (await assertRejects(
        () => hers.tool('app_update', { app: 'tally' }),
        Error,
      )).message,
      'vote.count is already number',
    )
    assertStringIncludes(
      await hers.tool('app_files', {
        app: 'tally',
        op: 'read',
        path: 'index.html',
      }),
      '<h1>Tally v2</h1>',
    )
    assertEquals(await votes(hers)(), ['ann', 'ann2'])

    // An app that was never installed has nothing to update to.
    assertStringIncludes(
      (await assertRejects(
        () => his.tool('app_update', { app: 'tally' }),
        Error,
      )).message,
      'was not installed from anywhere',
    )
  } finally {
    await k.stop()
  }
})

// An owner who installs their own app into another space and offers the copy
// there has one app on the list, the copy, not two (shelf.ts, T-123595).
test('an owner re-offering their own copy lists it once', async () => {
  let offer = (eid: string, space: string, at: string, of?: string) => ({
    space: { eid: space },
    app: {
      eid,
      published: { name: eid, version: 1, at, about: '' },
      installed: of ? { of, version: 1, sandboxed: null } : null,
    },
  })
  let origin = offer('box', 'box-space', '2026-09-22')
  let copy = offer('box-demo', 'demo-space', '2026-09-28', 'box')
  let other = offer('other', 'other-space', '2026-09-30')
  let theirs = offer('other-copy', 'ann-space', '2026-10-01', 'other')
  let asked: string[] = []
  let owners = (s: { eid: string }) => {
    asked.push(s.eid)
    return Promise.resolve(s.eid == 'ann-space' ? ['ann'] : ['jeff'])
  }
  let listed = await listable([origin, copy, other, theirs], owners)
  // Somebody else's copy never hides the app it came from.
  assertEquals(listed.map((o) => o.app.eid), [
    'box-demo',
    'other',
    'other-copy',
  ])
  // Only the spaces of a copy and its origin are asked who owns them.
  assertEquals(asked.sort(), [
    'ann-space',
    'box-space',
    'demo-space',
    'other-space',
  ])
})

// An install whose manifest is refused is refused before a byte is written:
// it once arrived only after the copy had been minted and its code written,
// leaving an app nobody asked for in the installer's space and counted
// against its ceiling (T-37809).
test(
  'an install refused on its manifest leaves nothing',
  async () => {
    let k = await kernel()
    let manifest = unique('recipe-manifest')
    try {
      let jeff = await k.account()
      let his = connector(k, jeff.cookie)
      let mine = jeff.email.split('@')[0]
      let write = (path: string, content: string) =>
        his.tool('app_files', {
          space: mine,
          app: 'recipes',
          op: 'write',
          path,
          content,
        })
      await his.tool('app_new', {
        blank: true,
        space: mine,
        slug: 'recipes',
        title: 'Recipes',
      })
      await write('index.html', '<h1>Recipes</h1>')
      await write('vocab.json', vocabFile({ recipe: { serves: num } }))
      await his.tool('app_deploy', { space: mine, app: 'recipes' })
      await his.tool('app_publish', {
        space: mine,
        app: 'recipes',
        name: manifest,
        about: 'A recipe box',
      })
      let pantry = `pantry-${crypto.randomUUID().slice(0, 8)}`
      await owned(k, jeff.person, pantry, 'Pantry')
      await his.tool('app_new', {
        blank: true,
        space: pantry,
        slug: 'shelf',
        title: 'Shelf',
      })
      await his.tool('app_files', {
        space: pantry,
        app: 'shelf',
        op: 'write',
        path: 'vocab.json',
        content: vocabFile({ recipe: { serves: txt } }),
      })
      await his.tool('app_deploy', { space: pantry, app: 'shelf' })
      // A published manifest may be valid where it was made but conflict
      // with a word homed in the space taking it. Refuse before making a copy.
      assertStringIncludes(
        (await assertRejects(
          () => his.tool('app_install', { space: pantry, name: manifest }),
          Error,
        )).message,
        'recipe.serves is number here and text in shelf',
      )
      assertEquals(
        (await his.tool('app_list', { space: pantry })).includes('recipes'),
        false,
      )
    } finally {
      await k.stop()
    }
  },
)

// A gallery verb says why its app is not on offer, and the call that clears it
// with whose call that is. Taking the first call the words name clears the
// state they name, and then the review is refused for its own reason (T-8592).
test(
  'a gallery verb names why its app is not on offer and the call that clears it',
  async () => {
    let k = await kernel()
    try {
      let jeff = await k.account()
      let agent = connector(k, jeff.cookie)
      let reviewer = connector(k, k.owner.cookie)
      let mine = jeff.email.split('@')[0]
      let slug = unique('draft')
      let name = `${mine}/${slug}`
      let said: string[] = []
      // The refusal a code review of the app gets.
      let refusal = async (app: string): Promise<string> => {
        try {
          await reviewer.tool('gallery_code_review', {
            app,
            verdict: 'approve',
            findings: 'Keeps its recipes in its own store.',
          })
        } catch (error) {
          said.push((error as Error).message)
          return (error as Error).message
        }
        throw new Error(`${app} was reviewed while not on offer`)
      }
      // The tools a refusal names, in the order it names them.
      let named = (text: string) =>
        [...text.matchAll(/([a-z_]+) [{]/g)].map(([, tool]) => tool)
      // Makes the first call a refusal names, with the arguments its words show.
      let takes = (text: string) => {
        let [, tool, json] = /([a-z_]+) ([{][^}]*[}])/.exec(text)!
        return agent.tool(tool, JSON.parse(json))
      }
      // Once the state the words named is cleared, the review is refused for its
      // own reason: the app is on offer and not waiting for review.
      let cleared = async () =>
        assert(
          (await refusal(name)).includes('is not waiting for gallery review'),
        )
      await agent.tool('app_new', {
        blank: true,
        access: 'public',
        space: mine,
        slug,
        title: slug,
      })
      await k.settled()
      // Never deployed: an owner or editor deploys it, then its owner publishes it.
      let fresh = await refusal(name)
      assertEquals(named(fresh), ['app_deploy', 'app_publish'])
      await agent.tool('app_files', {
        space: mine,
        app: slug,
        op: 'write',
        path: 'index.html',
        content: `<h1>${slug}</h1>`,
      })
      await takes(fresh)
      await k.settled()
      // Deployed, not published: publishing is the one call left.
      let built = await refusal(name)
      assertEquals(named(built), ['app_publish'])
      await takes(built)
      await k.settled()
      await cleared()
      // Friends access is never on offer; its owner sets it to public.
      await agent.tool('app_set', { space: mine, app: slug, access: 'friends' })
      await k.settled()
      let friends = await refusal(name)
      assertEquals(named(friends), ['app_set'])
      await takes(friends)
      await k.settled()
      await cleared()
      // In the trash: restoring it is the one call left.
      await agent.tool('app_delete', { space: mine, app: slug })
      await k.settled()
      let bin = await refusal(name)
      assertEquals(named(bin), ['app_restore'])
      await takes(bin)
      await k.settled()
      await cleared()
      // No app answers to one name, and no space answers to another.
      assertEquals(named(await refusal(`${mine}/nothing`)), ['app_list'])
      assertEquals(named(await refusal('nowhere/nothing')), ['app_published'])
      // Every call the refusals name is a listed tool that takes the arguments
      // its words show.
      let listed = (await agent.call('tools/list')).tools as {
        name: string
        inputSchema: { properties: Record<string, unknown> }
      }[]
      // The refusal of a trashed space names space_restore, which no step
      // in this test reaches, so its shape is checked here with the others.
      assert(
        listed.find((t) => t.name == 'space_restore')?.inputSchema.properties
          .space,
        'space_restore takes space',
      )
      for (let text of said) {
        for (let [, tool, json] of text.matchAll(/([a-z_]+) ([{][^}]*[}])/g)) {
          let found = listed.find((t) => t.name == tool)
          assert(found, `${tool} is a listed tool`)
          for (let arg of Object.keys(JSON.parse(json))) {
            assert(arg in found.inputSchema.properties, `${tool} takes ${arg}`)
          }
        }
      }
    } finally {
      await k.stop()
    }
  },
)
