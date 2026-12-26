// graph_query's refusals in an app space, said in the space's own words: a
// guessed word points at graph_schema before app_deploy, a property named alone
// is pointed at the app's components and never the platform's machinery, a
// word kept elsewhere says where.
import { test } from '@yaks/testing'
import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert'
import { connector, kernel, seed, txt, unique, vocabFile } from './probe.ts'

test('graph_query refusals in a checks app speak its words', async () => {
  let k = await kernel()
  try {
    let space = unique('checks')
    let { cookie } = await seed(k, [{ slug: space, apps: ['checks'] }])
    let agent = connector(k, cookie)
    await agent.tool('app_files', {
      app: 'checks',
      path: 'vocab.json',
      op: 'write',
      content: vocabFile({
        check: { note: txt, label: txt, id: txt, detail: txt },
        coloring_runtime: { printer: txt },
        chat: { text: txt },
        genealogy: { title: txt },
        source_work: { title: txt },
        wedding_photo: {
          path: txt,
          blob: { ...txt, ref: 'entity', death: 'detach' },
        },
      }),
    })
    await agent.tool('app_deploy', { app: 'checks' })
    let refused = (query: string, said: string) =>
      assertRejects(
        () => agent.tool('graph_query', { app: 'checks', query }),
        Error,
        said,
      )
    for (let word of ['lovedfirst_media_file', 'slug']) {
      let { message } = await refused(
        `.${word}`,
        `no component called ${word} — the app's vocab.json does not declare it`,
      )
      assertStringIncludes(message, 'edit vocab.json with app_files')
      assertStringIncludes(message, 'release it with app_deploy')
    }
    // A platform word with its own tool names that tool, never a vocab edit.
    for (
      let [word, tool] of [
        ['app', 'app_list('],
        ['app_error', 'app_errors('],
        ['app_errors', 'app_errors('],
      ]
    ) {
      let { message } = await refused(`.${word}`, tool)
      assertEquals(message.includes('vocab.json'), false)
    }
    await refused(
      '.sandwich',
      'Call graph_schema() to list the components and their properties.',
    )
    await refused(
      '.note',
      '.note is a property, not a component — try `.check.note`',
    )
    // The forms come nearest the query first: the component it selects.
    for (let comp of ['genealogy', 'source_work']) {
      await refused(
        `.${comp} .order=title`,
        `.title is a property, not a component — try \`.${comp}.title\``,
      )
    }
    await refused('.group .limit=4', '.face_group')
    let group = await refused(
      '.face_name_request&.group',
      '.face_name_request.group',
    )
    let groupRetry = /Try q: ("[^"]+")/.exec(group.message)?.[1]
    assertEquals(
      JSON.parse(
        await agent.tool('graph_query', {
          app: 'checks',
          q: JSON.parse(groupRetry!),
        }),
      ),
      [],
    )
    assertEquals(group.message.includes(' or "'), false)
    for (
      let [q, hint] of [
        ['.id', '.check.id'],
        ['.genealogy_maintainer', '.genealogy'],
        ['.work_source', '.source_work'],
      ]
    ) {
      await refused(q, hint)
    }
    for (
      let [q, hint] of [
        ['.check{note', '.check{note is written .check.note'],
        ['.check&.check.note^cake', 'Try q: ".check&.check.note=cake'],
        ['.check&.resulte', 'closest declared: .result'],
        ['.check.nte', 'closest declared: check.note'],
      ]
    ) {
      let error = await refused(q, hint)
      assertStringIncludes(error.message, 'https://yaks.app/docs/querying')
    }
    let query = (q: string) => agent.tool('graph_query', { app: 'checks', q })
    let { rows: [runtime] } = await agent.answer('graph_apply', {
      app: 'checks',
      bundles: [{ coloring_runtime: { printer: 'print-service' } }],
    })
    for (
      let q of [
        '.coloring_runtime&.fields=entity.eid,coloring_runtime.binding',
        '.coloring_service&.limit=2',
      ]
    ) {
      let { message } = await refused(q, 'coloring_runtime.printer')
      let retry = /Try q: ("[^"]+")/.exec(message)?.[1]
      assertStringIncludes(
        message,
        'connection.integration=app-<service-app-eid>',
      )
      let rows = JSON.parse(await query(JSON.parse(retry!)))
      assertEquals(
        rows.map((row: { entity: { eid: string } }) => row.entity.eid),
        [
          runtime.entity.eid,
        ],
      )
    }
    let compared = await refused(
      '.check="ice, cream"',
      'Try .check.id="ice, cream"',
    )
    let correction = '.check.id="ice, cream"'
    assertEquals(
      compared.message.indexOf(correction) <
        compared.message.indexOf('compares a component'),
      true,
    )
    assertEquals(compared.message.includes('.check.detail='), false)
    assertEquals(JSON.parse(await query(correction)), [])
    assertEquals(JSON.parse(await query('.chat&.count')), { count: 0 })
    assertEquals(
      JSON.parse(await query('.check&.select=check.note')),
      JSON.parse(await query('.check&.fields=check.note')),
    )
    let index = await refused('.face_indexed', 'closest declared:')
    assertStringIncludes(index.message, '.face_embedded')
    let count = await refused('.face_index_request.count', 'unknown property')
    assertStringIncludes(
      count.message,
      '.face_index_request.photo.photo_scanned.count',
    )
    let retry = /Try q: ("[^"]+")/.exec(count.message)?.[1]
    assertEquals(typeof retry, 'string')
    assertEquals(
      JSON.parse(
        await agent.tool('graph_query', {
          app: 'checks',
          query: JSON.parse(retry!),
        }),
      ),
      { count: 0 },
    )
    let photo = await refused(
      '.wedding_photo.bytes>0',
      '.wedding_photo.blob.blob.bytes',
    )
    assertStringIncludes(photo.message, 'wedding_photo has')
    assertEquals(
      photo.message.indexOf('.wedding_photo.blob.blob.bytes') <
        photo.message.indexOf('wedding_photo has'),
      true,
    )
    let admin = connector(k, k.owner.cookie)
    let app = 'yak/platform'
    let directory = (q: string) => admin.tool('graph_query', { app, q })
    let chat = await assertRejects(
      () => directory('.chat .limit=1'),
      Error,
      'operator_read',
    )
    assertStringIncludes(chat.message, 'self: true and q: ".entry&?content"')
    assertStringIncludes(chat.message, '.chat_message&?doc')
    assertEquals(chat.message.includes('.integration.chat'), false)
    assertEquals(
      Array.isArray(JSON.parse(await directory('.integration.chat'))),
      true,
    )

    let account = await assertRejects(
      () => directory('.chat_account&*'),
      Error,
      'rows are in the store of each app',
    )
    assertStringIncludes(account.message, 'self: true')
    assertEquals(
      JSON.parse(
        await agent.tool('graph_query', { app: 'checks', q: '.chat_account' }),
      ),
      [],
    )

    let expand = await assertRejects(
      () => directory('.member .expand=member.space'),
      Error,
      '.fields=',
    )
    let fields = /send q: ("[^"]+")/.exec(expand.message)![1]
    assertEquals(
      Array.isArray(JSON.parse(await directory(JSON.parse(fields)))),
      true,
    )

    let spaceTitle = await assertRejects(
      () => directory('.space .fields=space.slug,space.title'),
      Error,
      'A space’s display title is doc.title',
    )
    let spaceRetry = /Try q: ("[^"]+")/.exec(spaceTitle.message)![1]
    let spaces = JSON.parse(await directory(JSON.parse(spaceRetry)))
    assertEquals(
      spaces.some((row: { space: { slug: string }; doc?: { title: string } }) =>
        row.space.slug == 'yak' && !!row.doc?.title
      ),
      true,
    )

    let trash = await assertRejects(
      () => directory('.app.trashed'),
      Error,
      'app_list() lists retained apps',
    )
    assertStringIncludes(trash.message, 'app_restore(app: "<eid>")')
    let trashRetry = /send q: '([^']+)'/.exec(trash.message)![1]
    assertEquals(Array.isArray(JSON.parse(await directory(trashRetry))), true)
    for (
      let [query, fix] of [
        ['.app&.version .limit=1', '.app&.app.version&.limit=1'],
        ['.app.live', '.app.version>0&!trashed'],
        ['.listed', '.app&.published&.gallery.listed_at&!trashed'],
      ]
    ) {
      await assertRejects(
        () => admin.tool('graph_query', { app, q: query }),
        Error,
        fix,
      )
      assertEquals(
        Array.isArray(
          JSON.parse(await admin.tool('graph_query', { app, q: fix })),
        ),
        true,
      )
    }
    for (
      let [bad, good] of [
        ['.effect.done', '.effect.state=done'],
        [
          '.effect.name',
          '.effect .fields=effect.handler,effect.state,effect.at',
        ],
        [
          '.connection.status',
          '.connection ?answered ?refused .fields=connection.integration,answered.at,refused.at,refused.reason',
        ],
        [
          '.tunnel.by',
          '.member.role=owner&.member.space.tunnel&.fields=member.person,member.space',
        ],
        ['.ref.updated', '.ref&.updated.at'],
        ['.email.person', '.person&.email.address'],
      ]
    ) {
      await assertRejects(
        () => admin.tool('graph_query', { app, q: bad }),
        Error,
        good,
      )
      assertEquals(
        Array.isArray(
          JSON.parse(await admin.tool('graph_query', { app, q: good })),
        ),
        true,
      )
    }
    await assertRejects(
      () => admin.tool('graph_query', { q: '.name .in=yak/platform' }),
      Error,
      'use .space.slug',
    )
    let title = await assertRejects(
      () =>
        admin.tool('graph_query', {
          app,
          q: '.app .fields=app.slug,app.title',
        }),
      Error,
      'An app’s display title is doc.title',
    )
    let display =
      /\.app&\.fields=app\.slug,doc\.title\b/.exec(title.message)![0]
    assertEquals(
      Array.isArray(JSON.parse(
        await admin.tool('graph_query', { app, q: display }),
      )),
      true,
    )

    let wide = await assertRejects(
      () =>
        admin.tool('graph_query', {
          q: '.app ?created .fields=entity.eid,app.slug .limit=50000&.in=yak/platform',
        }),
      Error,
      'exceeds the limit of 10000',
    )
    let [first, next] = Array.from(
      wide.message.matchAll(/(?:Read a page with|continue with) (\{.+?\})/g),
      (match) => JSON.parse(match[1]) as { q: string },
    )
    let apps = JSON.parse(await admin.tool('graph_query', first))
    assertEquals(apps.length > 0, true)
    next.q = next.q.replace('<last entity.eid>', apps.at(-1).entity.eid)
    assertEquals(JSON.parse(await admin.tool('graph_query', next)), [])

    let screenshot = await assertRejects(
      () => admin.tool('graph_query', { app, q: '.app.screenshot' }),
      Error,
      'For release screenshots, send q:',
    )
    let sent = /send q: ("[^"]+")/.exec(screenshot.message)?.[1]
    assertEquals(sent, '".deploy.screenshot"')
    let rows = await admin.tool('graph_query', { app, q: JSON.parse(sent!) })
    assertEquals(Array.isArray(JSON.parse(rows)), true)
    let date = await assertRejects(
      () => admin.tool('graph_query', { app, q: '.deploy .order=-deploy.at' }),
      Error,
      'Release time is created.at on the same entity as deploy',
    )
    let correctedDate = /q: ("[^"]+")/.exec(date.message)?.[1]
    assertEquals(
      Array.isArray(JSON.parse(
        await admin.tool('graph_query', {
          app,
          q: JSON.parse(correctedDate!),
        }),
      )),
      true,
    )
    let effect = await assertRejects(
      () =>
        admin.tool('graph_query', { app, q: '.effect .order=-effect.updated' }),
      Error,
      'Use effect.at for when the run was recorded',
    )
    let correctedEffect = /q: ("[^"]+")/.exec(effect.message)![1]
    assertEquals(
      Array.isArray(JSON.parse(
        await admin.tool('graph_query', {
          app,
          q: JSON.parse(correctedEffect),
        }),
      )),
      true,
    )
    let handler = await assertRejects(
      () =>
        admin.tool('graph_query', {
          q: '.handler .limit=1 .in=yak/platform',
        }),
      Error,
      '.effect.handler',
    )
    assertEquals(handler.message.includes('.order=-created.at'), false)
    let corrected = /Try q: ("[^"]+")/.exec(handler.message)?.[1]
    assertEquals(typeof corrected, 'string')
    assertEquals(
      Array.isArray(JSON.parse(
        await admin.tool('graph_query', {
          q: JSON.parse(corrected!),
        }),
      )),
      true,
    )
    let { message } = await assertRejects(
      () =>
        admin.tool('graph_query', {
          app: 'yak/platform',
          q: '.space.reactivated=1',
        }),
      Error,
      'closest declared: space.active',
    )
    assertStringIncludes(message, 'space has')
    assertEquals(
      message.indexOf('closest declared: space.active') <
        message.indexOf('space has'),
      true,
    )
    await assertRejects(
      () =>
        admin.tool('graph_query', {
          app: 'yak/platform',
          q: '.space.slug=yak .fields=face_recognition.by,face_recognition.at,space.owner',
        }),
      Error,
      '.member.space=<space-eid> .member.role=owner .fields=member.person',
    )
    assertEquals(
      JSON.parse(
        await agent.tool('graph_query', {
          app: 'checks',
          q: '.wedding_photo.blob.blob.bytes>0&.count',
        }),
      ),
      { count: 0 },
    )
    assertEquals(
      JSON.parse(
        await agent.tool('graph_query', {
          app: 'checks',
          query: '.check.note&.count',
        }),
      ),
      { count: 0 },
    )
    let conflict = await refused(
      '.draft_conflict',
      ".draft_conflict is a component in the space's Operator store",
    )
    assertStringIncludes(conflict.message, 'self: true')
    assertStringIncludes(conflict.message, "q: '.draft_conflict'")

    let page = (q: string) =>
      k.at(
        `${space}.yaks.app`,
        `/checks/api/query?q=${encodeURIComponent(q)}`,
        {
          headers: { cookie },
        },
      )
    for (
      let [q, hint] of [
        ['.entity.eid=', '.doc.title~="part of the title"'],
        ['.entity.eid=""', 'Copy entity.eid from a result'],
        ['.check&.refs=', 'is written !refs for absence'],
        ['.check&!refs', '!comment.target for absence'],
        ['.app', `app_list(space: "${space}")`],
        ['.app&.trashed', `app_list(space: "${space}")`],
        ['.check&.trashed', `store_inspect(space: "${space}"`],
        ['.app_error', 'app_errors(app: "'],
      ]
    ) {
      await refused(q, hint)
      let response = await page(q)
      assertEquals(response.status, 400, q)
      assertStringIncludes((await response.json()).error.message, hint)
    }
    let q = '.check&!comment.target&.count'
    assertEquals(await (await page(q)).json(), { count: 0 })
    assertEquals(
      JSON.parse(await agent.tool('graph_query', { app: 'checks', q })),
      { count: 0 },
    )
  } finally {
    await k.stop()
  }
})
