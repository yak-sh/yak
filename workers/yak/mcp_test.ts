// The connector through the whole kernel (probe.ts `kernel`), by subject.
import { BROWSER_UA } from './report-testing.ts'
import { test } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertMatch,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import { toolCheck } from '@yaks/vocab/tools'
import { resultSummary } from '@yaks/context/result'

import {
  bearerFor,
  connector,
  kernel,
  meta,
  num,
  onPlus,
  owned,
  plainPage,
  signedIn,
  signIn,
  txt,
  unique,
  vocabFile,
  when,
} from './probe.ts'
import { PAGES, uriOf } from '../../plugins/yaks-app/guide.ts'
import { PROMPTS } from '../../plugins/yaks-app/prompts.ts'
import { digest } from '@yaks/graph/sha256'
import { toolEid } from '@yaks/tools'
import { facing, GUIDE, minted } from './mcp-probe.ts'

// A write's answer without its last line, which names the draft it landed
// in (tools.ts `landedIn`), and that draft.
let landed = (said: string) => {
  let [, words, draft] = /^([\s\S]*)\nIn draft ([0-9a-f-]+):[^\n]*$/.exec(said)!
  return { words, draft }
}
// An app_files listing begins with file paths and hashes, followed by
// draft status and recent release notes.
let starterPaths = 'index.html\nmain.tsx\npackage.json\ntheme.css'
let pagePaths = 'index.html'

let paths = (said: string) => {
  let lines = said.split('\n')
  let end = lines.findIndex((line) => !/ — sha256 [a-f0-9]{64}$/.test(line))
  return lines.slice(0, end < 0 ? undefined : end)
    .map((line) => line.slice(0, line.lastIndexOf(' — sha256 '))).join('\n')
}

let jeff54 = unique('jeff54')
let jeff_work54 = unique('jeff-work54')
let maya54 = unique('maya54')

test('the connector accepts a model family override on an app’s first build', async () => {
  let k = await kernel()
  let owner = await signIn(k)
  let space = unique('model-family')
  await owned(k, owner.person, space)
  let agent = connector(k, owner.cookie)
  let at = { space, app: 'stories' }
  await agent.tool('app_new', { space, slug: at.app, title: 'Stories' })
  await agent.tool('app_files', {
    ...at,
    op: 'write',
    path: 'index.html',
    content: '<h1>Stories</h1>',
  })
  await agent.tool('app_deploy', at)
  let { rows } = await agent.answer('graph_apply', {
    ...at,
    bundles: [{
      doc: { title: 'Story notes' },
      content: { body: 'The village keeps the lanterns lit.' },
    }, {
      staged: {},
      content: { body: 'Write a story from $notes.' },
      builder: {
        query: '$source .doc.title="Story notes", content.body=$notes',
        to: toolEid('builder_model'),
      },
    }],
  })
  let builder = rows.find((row) => row.builder)?.entity.eid
  assert(builder)
  await agent.tool('store_builder_build', { ...at, builder, model: 'astra' })
  let { rows: builds } = await agent.answer('graph_query', {
    ...at,
    query: `.build.builder=${builder}&*`,
  })
  assertEquals(builds.length, 1)
  let { variant } = builds[0].build as { variant: string }
  assertMatch(variant, /^shadow:/)
  // The address Claude's directory lists starts no image model; the same build
  // with a text model goes ahead. The same grant at `/mcp`, as a custom
  // connector in Claude holds, starts either.
  let bearer = await bearerFor(
    k,
    owner.cookie,
    '',
    'https://claude.ai/api/mcp/auth_callback',
  )
  let listed = connector(k, undefined, bearer, '/mcp/claude')
  let custom = connector(k, undefined, bearer)
  for (let name of ['store_builder_build', 'builder_build']) {
    let refused = await assertRejects(() =>
      listed.tool(name, { ...at, builder, model: 'gpt-image' })
    )
    assertStringIncludes(String(refused), 'yaks.app')
    assertStringIncludes(String(refused), 'Images, video and audio')
  }
  await listed.tool('store_builder_build', { ...at, builder, model: 'luna' })
  await custom.tool('store_builder_build', {
    ...at,
    builder,
    model: 'gpt-image',
  })
})

test('a platform vocabulary repair preserves the live app and its owner’s draft', async () => {
  let k = await kernel()
  let owner = await signIn(k)
  let space = unique('repair')
  await owned(k, owner.person, space)
  let agent = connector(k, owner.cookie)
  let platform = connector(k, k.owner.cookie)
  let at = { space, app: 'bakes' }
  await agent.tool('app_new', { space, slug: at.app, title: 'Bakes' })
  let write = (content: string) =>
    agent.answer('app_files', {
      ...at,
      op: 'write',
      path: 'index.html',
      content,
    })
  await write('<h1>Live bakes</h1>')
  await agent.tool('app_deploy', at)
  let draft = (await write('<h1>Unreleased bakes</h1>')).value?.draft
  let identity = (await k.dir.app((await k.dir.space(space))!, at.app))!
  let first = (await k.dir.deployAt(identity, 1))!
  let save = (entities: unknown[]) =>
    agent.answer('graph_apply', { ...at, entities })
  let read = async (query: string) =>
    (await agent.answer('graph_query', { ...at, query })).rows
  await save([{ entity: { eid: '$kept' }, doc: { title: 'Keep this' } }])
  let kept = await read('.doc.title="Keep this"')
  assertEquals(kept.length, 1)
  await assertRejects(() => read('.bread'), Error, 'unknown prop: .bread')
  let repair = {
    ...at,
    base: 1,
    message: 'Declare the bread name the page reads',
    repair_vocab:
      '{"$defs":{"bread":{"properties":{"name":{"type":"string"}}}}}',
  }
  await assertRejects(
    () => agent.tool('app_deploy', repair),
    Error,
    'platform admin required',
  )
  await platform.tool('app_deploy', repair)
  let second = (await k.dir.deployAt(identity, 2))!
  let { ['vocab.json']: vocabulary, ...otherFiles } = second.files
  assert(vocabulary)
  assertEquals(otherFiles, first.files)
  assert(second.by && second.by != owner.person)
  assertEquals((await k.dir.drafts(identity)).map((d) => d.eid), [draft])
  assertEquals(await read('.doc.title="Keep this"'), kept)
  assertEquals(await read('.bread'), [])
  await save([{ entity: { eid: '$bread' }, bread: { name: 'Country loaf' } }])
  assertEquals((await read('.bread')).map((row) => row.bread), [
    { name: 'Country loaf' },
  ])
})

test('the platform releases clean app links from live files and keeps the open draft', async () => {
  let k = await kernel()
  let owner = await signIn(k)
  let space = unique('clean-links')
  await owned(k, owner.person, space)
  let agent = connector(k, owner.cookie)
  let platform = connector(k, k.owner.cookie)
  let at = { space, app: 'paper' }
  await agent.tool('app_new', {
    space,
    slug: at.app,
    title: 'Paper',
    access: 'public',
  })
  let draft = (await agent.answer('app_files', {
    ...at,
    files: [
      {
        path: 'index.html',
        content: '<a href="news.html?lang=en&amp;from=home#lead">News</a>' +
          '<a href="https://outside.example/news.html">External</a>',
      },
      { path: 'news.html', content: '<h1 id="lead">News</h1>' },
      {
        path: 'nav.js',
        content: `link.href = 'news.html#lead'`,
      },
    ],
  })).value?.draft
  await agent.tool('app_deploy', { ...at, draft })
  let privateDraft = (await agent.answer('app_files', {
    ...at,
    path: 'index.html',
    content: '<h1>Private draft</h1>',
  })).value?.draft
  let report = { ...at, clean_page_links: 'report' }
  await assertRejects(
    () => agent.tool('app_deploy', report),
    Error,
    'platform admin required',
  )
  assertEquals((await platform.answer('app_deploy', report)).value?.files, [
    { path: 'index.html', count: 1 },
    { path: 'nav.js', count: 1 },
  ])
  assertEquals((await platform.answer('app_deploy', report)).value?.skipped, [{
    path: 'index.html',
    href: 'https://outside.example/news.html',
    reason: 'outside this app',
  }])
  let released = await platform.answer('app_deploy', {
    ...at,
    clean_page_links: 'release',
    base: 1,
  })
  assertEquals(released.value?.version, 2)
  let identity = (await k.dir.app((await k.dir.space(space))!, at.app))!
  assertEquals((await k.dir.drafts(identity)).map((d) => d.eid), [privateDraft])
  let live = await agent.answer('app_files', {
    ...at,
    op: 'read',
    path: 'index.html',
    draft: 'new',
  })
  assertStringIncludes(
    String(live.value?.content),
    'href="news?lang=en&amp;from=home#lead"',
  )
  assertStringIncludes(
    String(live.value?.content),
    'href="https://outside.example/news.html"',
  )
  assertEquals((await platform.answer('app_deploy', report)).value?.files, [])
})

test(
  'the connector: tools, a space made, an app served, errors seen',
  async () => {
    let k = await kernel()
    try {
      let person = crypto.randomUUID()
      await meta(k).apply([{ entity: { eid: person }, person: {} }])
      let agent = connector(k, await signedIn(k, person))
      for (let auth of ['', await signedIn(k, person)]) {
        let call = (
          method: string,
          params: unknown,
          headers: Record<string, string> = {},
        ) =>
          k.at('yaks.app', auth ? '/mcp' : '/mcp?auth=mixed', {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              accept: 'application/json, text/event-stream',
              ...(auth ? { cookie: auth } : {}),
              ...headers,
            },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
          })
        let modern = {
          _meta: {
            'io.modelcontextprotocol/protocolVersion': '2026-07-28',
            'io.modelcontextprotocol/clientCapabilities': {},
            'io.modelcontextprotocol/clientInfo': { name: 'gpt', version: '1' },
          },
        }
        for (
          let headers of <Record<string, string>[]> [{}, {
            'MCP-Protocol-Version': '2026-07-28',
            'Mcp-Method': 'tools/list',
          }]
        ) {
          let res = await call('tools/list', modern, headers)
          assertEquals(res.status, 200)
          if (auth) {
            assertStringIncludes(
              res.headers.get('server-timing')!,
              'hops;dur=1',
            )
          }
          let text = await res.text()
          let data = text.split('\n').find((line) => line.startsWith('data:'))
          assert(
            JSON.parse(data ? data.slice(5) : text).result.tools.length > 0,
          )
        }
        for (let protocolVersion of ['2025-06-18', '2025-11-25']) {
          let res = await call('initialize', {
            protocolVersion,
            capabilities: {},
            clientInfo: { name: 'probe', version: '1' },
          })
          assertEquals(res.status, 200)
          assert((await res.json()).result.protocolVersion)
        }
        let refused = await call('tools/list', modern, {
          'MCP-Protocol-Version': '2026-07-28',
          'Mcp-Method': 'tools/call',
        })
        assertEquals(refused.status, 400)
        assertEquals((await refused.json()).error.code, -32020)
      }
      // Nobody is answered anything of the person's — and the refusal says
      // so in a sentence, with where signing in happens, like every other
      // door (C-32607 item 1), and carries the challenge a host reads to
      // offer signing in (T-34349). What nobody is answered is the pre-auth
      // surface, held in its own test below (T-33030).
      let shut = await k.at('yaks.app', '/mcp?auth=mixed', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{"jsonrpc":"2.0","id":1,"method":"tools/call",' +
          '"params":{"name":"app_list"}}',
      })
      assertEquals(shut.status, 401)
      let refusal = (await shut.json()).result
      assertEquals(refusal.isError, true)
      assertStringIncludes(
        refusal.content[0].text,
        'sign in at https://yaks.app',
      )
      assertStringIncludes(
        refusal._meta['mcp/www_authenticate'][0],
        'resource_metadata=',
      )
      await assertRejects(
        () => connector(k).call('prompts/get', { name: 'make' }),
        Error,
        '401',
      )
      let init = await agent.call('initialize', {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'probe', version: '0' },
      })
      assertEquals(init.protocolVersion, '2025-03-26')
      facing(init.serverInfo)
      let { tools } = await agent.call('tools/list')
      assert(tools.every((t: { inputSchema: unknown }) => t.inputSchema))
      let appNew = tools.find((t: { name: string }) => t.name == 'app_new')
      let blank = appNew?.inputSchema.properties.blank
      assertEquals([blank?.type, blank?.default], ['boolean', false])
      // Every one arrives with a title and the four hints (T-34345, T-34346),
      // because a host decides what it may call without asking from these and
      // both directories check them mechanically. hints_test.ts pins which
      // tool is which; here is the proof they survive the wire — the audit
      // found `about` reaching a client as a bare name and nothing else.
      type Listed = { title?: string; annotations?: Record<string, unknown> }
      for (let t of tools as (Listed & { name: string })[]) {
        assert(t.title, `${t.name} arrived with no title`)
        // The title is in the annotations too, which is where the Claude
        // directory reads a listing's display name (T-37748).
        assertEquals(t.annotations?.title, t.title, t.name)
        assertEquals(Object.keys(t.annotations ?? {}).sort(), [
          'destructiveHint',
          'idempotentHint',
          'openWorldHint',
          'readOnlyHint',
          'title',
        ], t.name)
      }
      // The four hints alone: the title beside them is pinned just above.
      let hints = (name: string) => {
        let said = (tools as (Listed & { name: string })[])
          .find((t) => t.name == name)?.annotations
        if (!said) return said
        let { title: _title, ...four } = said
        return four
      }
      // Listing a person's own apps is not a thing to stop and ask about;
      // throwing one away is.
      assertEquals(hints('app_list'), {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      })
      assertEquals(hints('app_delete'), {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      })
      // A create only adds; a letter leaves the platform for good. And an
      // app coming back out of the trash destroys nothing, however many times
      // it is asked (T-34430).
      assertEquals(hints('app_new')?.destructiveHint, false)
      assertEquals(hints('app_restore'), {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      })
      assertEquals(hints('store_mail_send')?.openWorldHint, true)
      // A client accepts both an ordinary row (including this platform's
      // kind/space words) and a summary of an answer kept in the graph.
      // Compile each distinct shape once, as a client does for its catalog.
      let shapes = new Map<string, Record<string, unknown>>()
      for (
        let t of tools as {
          name: string
          outputSchema: Record<string, unknown>
        }[]
      ) {
        assert(t.outputSchema, `${t.name} declares its answer`)
        if (['graph_schema', 'code_mode', 'result_query'].includes(t.name)) {
          continue
        }
        shapes.set(JSON.stringify(t.outputSchema), t.outputSchema)
      }
      let summary = resultSummary('r1', { rows: [{ title: 'Dune' }] })
      for (let shape of shapes.values()) {
        let fits = toolCheck(shape)
        assertEquals(
          fits({
            result: [{
              entity: { eid: 'b1' },
              kind: 'book',
              space: 'shelf',
              book: { title: 'Dune' },
            }],
          }),
          [],
        )
        assert(fits(summary).length > 0)
      }
      let schema = tools.find((t: { name: string }) =>
        t.name == 'graph_schema'
      )!
        .outputSchema
      assertEquals(toolCheck(schema)({ $defs: {} }), [])
      assert(toolCheck(schema)(summary).length > 0)

      // What a model reads before anything else: the address, the five
      // steps, and the store a page writes to — enough to build the first
      // app with its data without opening anything (T-32481).
      for (
        let said of [
          // The platform's name, said before anything else: an agent that
          // only ever read the address called the place "Yaks" (T-34302).
          'This is yaks.app',
          '<space>.yaks.app/<app>/',
          'app_new',
          'app_files',
          'app_deploy',
          './api/client.js',
          'vocab.json',
          "subscribe('.doc', draw)",
          uriOf('store'),
          // Who an app is for is part of making it (T-32504).
          "access 'open'",
          'member_add',
          // An entity spans apps, and the person's agent is told so before
          // it builds the second one (T-32701).
          'the same thing in every app',
          "'.book&?loan'",
          "store('/lending/api/')",
          // An app is a plugin: publishable, installable, pinned (T-32890).
          'app_publish',
          'app_install',
          'nothing shared but',
          'pinned to the version it was installed at',
          // A row carries the components its filter names (T-32699), which is
          // what a page draws from — the one thing that silently emptied a
          // working page's titles (T-32953).
          "query('.recipe&?doc')",
        ]
      ) assertStringIncludes(init.instructions, said)
      let says = (name: string) =>
        tools.find((t: { name: string }) => t.name == name).description
      assertStringIncludes(says('app_files'), './api/client.js')
      assertStringIncludes(says('app_files'), 'never localStorage')
      // The generic tier states its own grammar (@yaks/mcp): a query line
      // in, and bundles to write.
      assertStringIncludes(says('graph_query'), '.component.property=value')
      assertStringIncludes(says('graph_apply'), 'bundles')
      // And each of them names the page that documents it, which is what a
      // directory reviewing a connector asks of a tool that queries something.
      for (
        let [name, page] of [
          ['graph_query', 'querying'],
          ['search', 'querying'],
          ['graph_apply', 'store'],
          ['graph_schema', 'components'],
        ]
      ) {
        assertStringIncludes(
          says(name),
          `https://yaks.app/docs/${page}`,
        )
      }
      // The mailbox says which one it is, because the tool list is where a
      // model with a mail connector beside this one decides what "check my
      // email" meant (T-34149).
      assertStringIncludes(says('mail_list'), '<space>.<app>@yaks.app')
      assertStringIncludes(says('mail_list'), "not a person's own mailbox")
      // And the instructions say the same thing once more, where an agent
      // reads it before it has chosen any tool at all.
      assertStringIncludes(init.instructions, 'check my email')

      // The guide the tool descriptions point at, offered as a resource and
      // read from the address that serves it — and the pages that go deep on
      // one subject each, beside it (T-32982).
      assert(init.capabilities.resources, 'resources are offered')
      // The advertised logging door still answers on the SDK v2 extension.
      assertEquals(await agent.call('logging/setLevel', { level: 'error' }), {})
      let { resources } = await agent.call('resources/list')
      assertEquals(
        resources.map((r: { uri: string }) => r.uri),
        [GUIDE, ...PAGES.map((p) => uriOf(p.slug))],
      )
      // The description is the only thing an agent sees before choosing, so
      // it is what the listing must carry.
      for (let p of PAGES) {
        let listed = resources.find(
          (r: { uri: string }) => r.uri == uriOf(p.slug),
        )
        assertEquals(listed.title, p.title)
        assertEquals(listed.description, p.description)
        assertEquals(listed.mimeType, 'text/markdown')
      }
      let read = await agent.call('resources/read', { uri: GUIDE })
      assertMatch(read.contents[0].text, /api\/client\.js/)
      // The map names the composition, and its page teaches it with the
      // person's own example: a book from one app wearing a loan from another
      // (T-32701).
      assertStringIncludes(read.contents[0].text, '## Cross-App Data')
      let spans = await agent.call('resources/read', { uri: uriOf('entities') })
      assertStringIncludes(spans.contents[0].text, '.book&?loan')
      assertStringIncludes(spans.contents[0].text, "store('/lending/api/')")
      // The map still names each page, so a person reading only the guide
      // knows the depth is there (T-32982).
      for (let p of PAGES) {
        assertStringIncludes(read.contents[0].text, uriOf(p.slug))
      }

      // A page is read through this door, and served at the same address to
      // whoever follows the link — one file, two ways in.
      let deep = await agent.call('resources/read', { uri: uriOf('querying') })
      assertEquals(deep.contents[0].uri, uriOf('querying'))
      assertEquals(deep.contents[0].mimeType, 'text/markdown')
      assertStringIncludes(deep.contents[0].text, '# Querying')
      assertStringIncludes(deep.contents[0].text, '.doc')
      let got = await k.at('yaks.app', '/docs/querying.md')
      assertEquals(got.status, 200)
      assertEquals(await got.text(), deep.contents[0].text)

      // And the same words as a tool (T-34284), because an agent that cannot
      // fetch yaks.app cannot follow a link and a resource is a thing only
      // some clients read. No page is the map, which opens with its own
      // heading; the description names every page, so the choice is made from
      // the tool list.
      let guide = tools.find((t: { name: string }) => t.name == 'guide')
      assertEquals(guide.annotations.readOnlyHint, true)
      for (let p of PAGES) assertStringIncludes(guide.description, p.slug)
      // Public documentation needs no account or space. A large page stays
      // in the public catalogue; the tool can check its length and passages
      // through jq while its resource still serves the complete source.
      let docs = connector(k, undefined, undefined, '/mcp?auth=mixed')
      let excerpt = (text: string, checks: string[] = []) => ({
        length: text.length,
        start: text.slice(0, 120),
        end: text.slice(-120),
        checks: checks.map((check) => text.includes(check)),
      })
      let guideRead = async (page?: string, checks: string[] = []) => {
        let reply = await docs.call('tools/call', {
          name: 'guide',
          arguments: page ? { page } : {},
        })
        assert(!reply.isError, reply.content[0].text)
        let kept = reply.structuredContent
        if (!kept.id) return excerpt(reply.content[0].text, checks)
        assertEquals(kept.scope, 'catalogue')
        let narrowed = await docs.call('tools/call', {
          name: 'result_query',
          arguments: {
            scope: kept.scope,
            id: kept.id,
            query: '.result[0].content.body | {' +
              'length: length, start: .[:120], "end": .[-120:], checks: [' +
              checks.map((check) => `contains(${JSON.stringify(check)})`).join(
                ',',
              ) +
              ']}',
          },
        })
        assert(!narrowed.isError, narrowed.content[0].text)
        return narrowed.structuredContent.values[0]
      }
      let map = await guideRead(undefined, ['# '])
      assertEquals(
        map,
        excerpt(
          await (await k.at('yaks.app', '/docs.md')).text(),
          ['# '],
        ),
      )
      assertEquals(
        await guideRead('mail'),
        excerpt(
          await (await k.at('yaks.app', '/docs/mail.md')).text(),
        ),
      )
      // A name that is no page is a typo, not a refusal: the map, with one
      // line above it naming what there is.
      let missed = await guideRead('nope', [
        'There is no guide page `nope`',
        'querying',
      ])
      assertEquals(missed.checks, [true, true])
      assertEquals(missed.end, map.end)
      assert(missed.length > map.length)

      // The platform draws nothing of its own (T-37572): no `ui://` view of
      // its own on the resource list, and no tool naming one. A page a host
      // merely reads carries no render metadata either; only an app's own
      // view does (declared.ts).
      for (let name of ['app_list', 'app_errors']) {
        assertEquals(
          tools.find((t: { name: string }) => t.name == name)._meta?.ui,
          undefined,
        )
      }
      assertEquals(
        (resources.find((r: { uri: string }) => r.uri == GUIDE))._meta,
        undefined,
      )
      await assertRejects(
        () => agent.call('resources/read', { uri: 'ui://yaks/apps' }),
        Error,
      )
      await assertRejects(
        () => agent.call('resources/read', { uri: 'https://yaks.app/nope' }),
        Error,
        'not found',
      )

      // The doors a person picks by name (T-32981): declared beside tools,
      // listed with the arguments a client asks them to fill in, and got as
      // one message written in their own voice.
      assertEquals(init.capabilities.prompts, { listChanged: true })
      let { prompts } = await agent.call('prompts/list')
      assertEquals(prompts.map((p: { name: string }) => p.name), [
        'make',
        'fix',
        'share',
        'publish',
        'app-ideas',
        'work-on',
      ])
      let make = prompts.find((p: { name: string }) => p.name == 'make')
      assertEquals(make.title, 'Make something new')
      assertEquals(make.arguments, [{
        name: 'what',
        description: PROMPTS[0].arguments[0].description,
        required: true,
      }])
      let picked = await agent.call('prompts/get', {
        name: 'make',
        arguments: { what: 'a chore board for the house' },
      })
      // Preserve the old Zod object's permissive stripping of extra keys.
      assertEquals(
        await agent.call('prompts/get', {
          name: 'make',
          arguments: { what: 'a chore board for the house', extra: 'ignored' },
        }),
        picked,
      )
      assertEquals(picked.messages.length, 1)
      assertEquals(picked.messages[0].role, 'user')
      assertEquals(picked.messages[0].content.type, 'text')
      assertStringIncludes(
        picked.messages[0].content.text,
        'a chore board for the house',
      )
      // An optional argument left out still reads as a sentence.
      assertStringIncludes(
        (await agent.call('prompts/get', { name: 'fix' }))
          .messages[0].content.text,
        'my apps',
      )
      // The ideas door (T-34557), asked by somebody who has made nothing
      // here yet: the question, the guidance, and no sign-in line — they are
      // signed in, so an idea is one tool call from being an app.
      let ideas = (await agent.call('prompts/get', { name: 'app-ideas' }))
        .messages[0].content.text
      assertStringIncludes(ideas, "Any yaks.app ideas you think I'd like")
      assertStringIncludes(ideas, 'I have not made anything there yet')
      assertStringIncludes(ideas, 'https://yaks.app/docs.md')
      assertEquals(ideas.includes('https://yaks.app/login'), false)
      // The spec's two -32602s: a name nobody offers, and a required
      // argument nobody filled in.
      await assertRejects(
        () => agent.call('prompts/get', { name: 'nope' }),
        Error,
        'not found',
      )
      await assertRejects(
        () => agent.call('prompts/get', { name: 'make' }),
        Error,
        'Invalid arguments for prompt make',
      )

      // A space, then an app in it; the slugs are one per namespace.
      assertMatch(
        await agent.tool('space_new', { slug: jeff54, title: 'Jeff' }),
        new RegExp(`${jeff54}\\.yaks\\.app`),
      )
      await assertRejects(
        () => agent.tool('space_new', { slug: jeff54, title: 'Again' }),
        Error,
        'taken',
      )
      await assertRejects(
        () => agent.tool('space_new', { slug: 'Not A Slug', title: 'x' }),
        Error,
        'slug',
      )
      assertMatch(
        await agent.tool('app_new', {
          space: jeff54,
          slug: 'recipes',
          title: 'Recipe box',
          access: 'public',
          blank: true,
        }),
        /not deployed/,
      )
      await agent.tool('app_files', {
        space: jeff54,
        app: 'recipes',
        path: 'index.html',
        content: plainPage('Recipe box'),
      })
      // A space needs no naming: the caller's own is the default, and with
      // more than one the tools say which names there are (T-32482).
      assertMatch(
        await agent.tool('app_new', {
          slug: 'garden',
          title: 'Garden',
          blank: true,
        }),
        new RegExp(`app ${jeff54}/garden `),
      )
      await agent.tool('app_files', {
        app: 'garden',
        path: 'index.html',
        content: plainPage('Garden'),
      })
      assertEquals(
        paths(await agent.tool('app_files', { app: 'garden', op: 'list' })),
        pagePaths,
      )
      // Working on one of them is one prompt whatever they have (T-6150):
      // its apps are what its argument completes to, and the one picked is
      // read back where it stands.
      assertEquals(init.capabilities.completions, {})
      let completed = await agent.call('completion/complete', {
        ref: { type: 'ref/prompt', name: 'work-on' },
        argument: { name: 'app', value: 'g' },
      })
      assertEquals(completed.completion.values, ['garden'])
      assertStringIncludes(
        (await agent.call('prompts/get', {
          name: 'work-on',
          arguments: { app: 'Recipe box' },
        })).messages[0].content.text,
        `## ${jeff54}/recipes`,
      )
      await assertRejects(
        () =>
          agent.call('prompts/get', {
            name: 'work-on',
            arguments: { app: 'nope' },
          }),
        Error,
        'No app of yours is called nope',
      )
      await owned(k, person, jeff_work54, 'Work')
      await assertRejects(
        () => agent.tool('app_new', { slug: 'x', title: 'X' }),
        Error,
        `name one of ${jeff54}, ${jeff_work54}`,
      )
      // But naming the app is naming the space: someone in two spaces is not
      // asked which of them their own app sits in, the way the app's own
      // namespaced tool never asks (C-32730 item 6). app_new keeps asking —
      // it names an app nobody has yet.
      assertEquals(
        paths(await agent.tool('app_files', { app: 'garden', op: 'list' })),
        pagePaths,
      )
      // The generic tier reads the caller's whole reach and names no app, so
      // a person with nothing saved anywhere reads nothing (T-33812).
      assertEquals(
        JSON.parse(await agent.tool('graph_query', { q: '.doc' })),
        [],
      )
      // Two spaces holding the slug is the one question worth asking, and
      // the refusal says which two and why.
      await agent.tool('app_new', {
        space: jeff_work54,
        slug: 'garden',
        title: 'Work garden',
      })
      let which = await assertRejects(
        () => agent.tool('app_files', { app: 'garden', op: 'list' }),
        Error,
        `name one of ${jeff54}, ${jeff_work54} — each has an app garden`,
      )
      assert(!which.message.includes('list takes'), which.message)
      await agent.tool('app_delete', { space: jeff_work54, app: 'garden' })
      assertEquals(
        paths(await agent.tool('app_files', { app: 'garden', op: 'list' })),
        pagePaths,
      )

      // Schema descriptions are installed by deployment, not a first read.
      await agent.tool('app_files', {
        space: jeff54,
        app: 'garden',
        files: [{ path: 'vocab.json', content: JSON.stringify({ $defs: {} }) }],
      })
      await agent.tool('app_deploy', { space: jeff54, app: 'garden' })
      // Naming schema rows still reads them through this same door.
      let catalog = JSON.parse(
        await agent.tool('graph_query', {
          q: '._comp.name=doc&?doc',
        }),
      ) as { _comp: { name: string }; doc: { title: string } }[]
      assert(catalog.length > 0)
      assert(
        catalog.every((r) => r._comp.name == 'doc' && r.doc.title == 'doc'),
      )

      // Files written through the tool serve at the app's address, and the
      // first app answers the space's bare hostname. A write says what it
      // stored — bytes and sha256 — so a transcription is checked in the
      // call that made it (T-34337).
      let page = '<!doctype html><h1>Our recipe box</h1>'
      let app = { space: jeff54, app: 'recipes' }
      let one = landed(
        await agent.tool('app_files', {
          ...app,
          op: 'write',
          path: 'index.html',
          content: page,
        }),
      )
      assertEquals(
        one.words,
        `wrote index.html → https://${jeff54}.yaks.app/recipes/ — ` +
          `${page.length} bytes, sha256 ${await digest(
            new TextEncoder().encode(page),
          )}; staged for app_deploy`,
      )
      // And `op` is not needed to say so: path and content are the write,
      // which is what the description always promised (T-34337).
      await agent.tool('app_files', {
        ...app,
        path: 'css/site.css',
        content: 'h1{}',
      })
      assertEquals(
        paths(await agent.tool('app_files', { ...app, op: 'list' })),
        `css/site.css\n${pagePaths}`,
      )
      // A whole app in one call, and one answer naming every file it wrote
      // (C-32624 item 5). Written out rather than spread, because the point
      // is what is absent: no `op` at all, the way `initialize` step 2
      // teaches it, since a `files` batch is the write (C-32730 item 1).
      let both = landed(
        await agent.tool('app_files', {
          space: jeff54,
          app: 'recipes',
          files: [
            { path: 'app.js', content: 'export let go = () => {}' },
            { path: '/img/logo.svg', content: '<svg/>' },
          ],
        }),
      )
      // One conversation goes on in the draft its first write opened.
      assertEquals(both.draft, one.draft)
      assertEquals(
        both.words,
        `wrote 2 files → https://${jeff54}.yaks.app/recipes/:\n` +
          `app.js — 24 bytes, sha256 ${await digest(
            new TextEncoder().encode('export let go = () => {}'),
          )}\nimg/logo.svg — 6 bytes, sha256 ${await digest(
            new TextEncoder().encode('<svg/>'),
          )}\nStaged for app_deploy.`,
      )
      assertEquals(
        paths(await agent.tool('app_files', app)),
        `app.js\ncss/site.css\nimg/logo.svg\n${pagePaths}`,
      )
      assertEquals(
        await agent.tool('app_files', {
          ...app,
          path: 'img/logo.svg',
        }),
        '<svg/>',
      )
      // A call it cannot place is told the likely fix, read off what it
      // sent, and any argument the tool has no use for; only a call with
      // nothing to guess from hears every op with what it takes.
      for (
        let [args, said] of [
          [
            { path: 'a.js', contents: 'x' },
            "Send the file's text as content, not contents: a write takes " +
            'path and content',
          ],
          [{ path: 'a.js', colour: 'x' }, 'patch (path, find and replace'],
          [{ path: 'a.js', colour: 'x' }, 'app_files takes no colour.'],
        ] as const
      ) {
        let e = await assertRejects(
          () => agent.tool('app_files', { ...app, ...args }),
          Error,
        )
        assertStringIncludes(e.message, said)
      }
      await assertRejects(
        () => agent.tool('app_files', { ...app, op: 'get' }),
        Error,
        'op: wants one of "list", "read"',
      )
      await assertRejects(
        () => agent.tool('app_files', { ...app, op: 'history' }),
        Error,
        'Set path to a file path relative to the app root',
      )
      await assertRejects(
        () => agent.tool('app_files', { ...app, files: [{ path: 'x.js' }] }),
        Error,
        'files[0].content is required',
      )
      await agent.tool('app_files', { ...app, op: 'delete', path: 'app.js' })
      await agent.tool('app_files', {
        ...app,
        op: 'delete',
        path: 'img/logo.svg',
      })
      assertEquals(
        await agent.tool('app_files', {
          ...app,
          op: 'read',
          path: 'index.html',
        }),
        page,
      )
      // A file a person asks to be rid of: gone from the listing and from
      // the address, and asking twice, as a call cut off and sent again
      // does, says it already went rather than pretending.
      await agent.tool('app_files', {
        ...app,
        op: 'write',
        path: 'draft.html',
        content: '<p>oops',
      })
      assertMatch(
        await agent.tool('app_files', {
          ...app,
          op: 'delete',
          path: 'draft.html',
        }),
        /deleted draft\.html/,
      )
      assertMatch(
        await agent.tool('app_files', {
          ...app,
          op: 'delete',
          path: 'draft.html',
        }),
        /already deleted draft\.html/,
      )
      assertEquals(
        (await k.at(`${jeff54}.yaks.app`, '/recipes/draft.html')).status,
        404,
      )
      // A .json write is parsed in the same breath, so a miscounted bracket
      // is caught in the call that made it rather than once the app serves
      // broken (T-34337). Both files land — the verdict is a sentence, not a
      // refusal, since a half-written file is a thing agents write on purpose.
      assertStringIncludes(
        await agent.tool('app_files', {
          ...app,
          path: 'vocab.json',
          content: vocabFile({ recipe: { serves: num } }),
        }),
        '64 bytes, sha256 ',
      )
      assertStringIncludes(
        await agent.tool('app_files', {
          ...app,
          path: 'vocab.json',
          content: '{"$defs": {"recipe": {"properties": {}}}',
        }),
        'NOT valid JSON — ',
      )
      await agent.tool('app_files', {
        ...app,
        op: 'delete',
        path: 'vocab.json',
      })
      // A patch is the read-modify-write loop in one call: exact, and once.
      assertStringIncludes(
        await agent.tool('app_files', {
          ...app,
          path: 'index.html',
          find: 'Our recipe box',
          replace: 'The recipe box',
        }),
        `patched index.html → https://${jeff54}.yaks.app/recipes/ — `,
      )
      assertEquals(
        await agent.tool('app_files', {
          ...app,
          path: 'index.html',
        }),
        '<!doctype html><h1>The recipe box</h1>',
      )
      await assertRejects(
        () =>
          agent.tool('app_files', {
            ...app,
            op: 'patch',
            path: 'index.html',
            find: 'Our recipe box',
            replace: 'x',
          }),
        Error,
        'find matched 0 times in index.html',
      )
      await assertRejects(
        () =>
          agent.tool('app_files', {
            ...app,
            path: 'index.html',
            content: 'overwrite',
            find: 'The recipe box',
            replace: 'Recipe cards',
          }),
        Error,
      )
      assertEquals(
        await agent.tool('app_files', { ...app, path: 'index.html' }),
        '<!doctype html><h1>The recipe box</h1>',
      )
      // Many edits across files are one call, written together (T-134951).
      await agent.tool('app_files', {
        ...app,
        path: 'site.css',
        content: 'h1 { color: red }',
      })
      assertStringIncludes(
        await agent.tool('app_files', {
          ...app,
          op: 'patch',
          edits: [
            {
              path: 'index.html',
              find: 'The recipe box',
              replace: 'Our recipe box',
            },
            { path: 'site.css', find: 'red', replace: 'blue' },
          ],
        }),
        'patched 2 places in 2 files:\nedits[0] index.html: line 1\n' +
          'edits[1] site.css: line 1\nindex.html → ',
      )
      assertEquals(
        await agent.tool('app_files', { ...app, op: 'read', path: 'site.css' }),
        'h1 { color: blue }',
      )
      await agent.tool('app_files', {
        ...app,
        path: 'labels.txt',
        content: 'Old header\nOld footer',
      })
      let mark = { path: 'labels.txt', find: 'Old', replace: 'New', all: true }
      await agent.tool('app_files', {
        ...app,
        op: 'patch',
        edits: [mark, { path: mark.path, find: 'New footer', replace: 'End' }],
      })
      await agent.tool('app_files', {
        ...app,
        op: 'patch',
        ...mark,
        find: 'e',
        replace: 'E',
      })
      assertEquals(
        await agent.tool('app_files', { ...app, op: 'read', path: mark.path }),
        'NEw hEadEr\nEnd',
      )
      await agent.tool('app_files', { ...app, op: 'delete', path: mark.path })
      // One edit that misses writes none of them.
      await assertRejects(
        () =>
          agent.tool('app_files', {
            ...app,
            op: 'patch',
            edits: [
              { path: 'site.css', find: 'blue', replace: 'green' },
              { path: 'site.css', find: 'blue', replace: 'x' },
            ],
          }),
        Error,
        'find matched 0 times in site.css (edits[1]). Edits apply in order.',
      )
      assertEquals(
        await agent.tool('app_files', { ...app, op: 'read', path: 'site.css' }),
        'h1 { color: blue }',
      )
      await agent.tool('app_files', {
        ...app,
        op: 'delete',
        path: 'site.css',
      })
      // A file that is NOT text goes as base64 (T-34263): the `.wasm` an
      // app's worker imports cannot be `content: string`, and a deploy that
      // cannot carry it is a worker compiled from another language that can
      // never be uploaded. The bytes come back byte for byte, typed as wasm.
      let wasm = Deno.readFileSync(
        new URL('./fixtures/add.wasm', import.meta.url),
      )
      await agent.tool('app_files', {
        ...app,
        op: 'write',
        path: 'add.wasm',
        base64: btoa(String.fromCharCode(...wasm)),
      })
      let pending = await k.at(`${jeff54}.yaks.app`, '/recipes/add.wasm')
      assertEquals(pending.status, 404)
      await pending.body?.cancel()
      await assertRejects(
        () =>
          agent.tool('app_files', {
            ...app,
            op: 'write',
            path: 'x.wasm',
            base64: 'not base64!',
          }),
        Error,
        'base64: not base64',
      )
      // A picture is read the way a decoder reads it (T-123684): a PNG made
      // up by hand is refused, saying what to send in its place.
      await assertRejects(
        () =>
          agent.tool('app_files', {
            ...app,
            path: 'icon.png',
            base64: btoa(
              '\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\x02\0\0\0\x02\0\x08\x06' +
                '\0\0\0\0\0\0\0',
            ),
          }),
        Error,
        'icon.png does not decode: its IHDR chunk fails its checksum. ' +
          'Write the icon as icon.svg instead',
      )
      assertMatch(await agent.tool('app_deploy', app), /v1/)
      let back = await k.at(`${jeff54}.yaks.app`, '/recipes/add.wasm')
      assertEquals(back.headers.get('content-type'), 'application/wasm')
      assertEquals(new Uint8Array(await back.arrayBuffer()), wasm)
      await agent.tool('app_files', { ...app, op: 'delete', path: 'add.wasm' })
      assertMatch(await agent.tool('app_deploy', app), /v2/)
      let served = await k.at(`${jeff54}.yaks.app`, '/recipes/')
      assertEquals(served.status, 200)
      // The page as written, given the app's own address to resolve its
      // relative URLs against (apps.ts `based`, T-32907).
      let html = await served.text()
      assertStringIncludes(html, '<h1>Our recipe box</h1>')
      assertStringIncludes(html, '<base href="/recipes/">')
      // No app is the space's front page unless somebody says so, so the
      // bare hostname lists what is here (T-33040, home_test.ts).
      let bare = await k.at(`${jeff54}.yaks.app`, '/', { redirect: 'manual' })
      assertEquals(bare.status, 200)
      assertStringIncludes(await bare.text(), 'href="/recipes/"')

      // The graph tier, which is @yaks/mcp's (T-33812): bundles in, the batch
      // as applied out — every entity it touched, wearing what moved, and the
      // `$alias` the batch called a minted one by, so a second batch can use
      // the eids the first minted without reading a sentence.
      let cake = minted(
        await agent.tool('graph_apply', {
          bundles: [{
            entity: { eid: '$cake' },
            // A brand-new entity wearing nothing but shared words has no home
            // to go to, and this person has two apps: `$app` says which
            // (T-33812), where the tool's own argument used to.
            $app: 'recipes',
            doc: { title: "Grandma's lemon cake" },
          }],
        }),
        '$cake',
      )
      assert(cake, 'the batch says what it named its new entity')
      let [hit] = JSON.parse(
        await agent.tool('graph_query', { q: `id=${cake}` }),
      )
      assertEquals(hit.entity.eid, cake)
      assertEquals(hit.doc.title, "Grandma's lemon cake")
      // A listing is what the person saved: the store's stamps about saving
      // it are not in the answer unless the filter names one.
      assert(!('created' in hit), 'no stamp rides an unasked-for listing')
      let stamped = JSON.parse(
        await agent.tool('graph_query', { q: '.doc&.created' }),
      )
      assertEquals(stamped.length, 1)
      assert(stamped[0].created, 'naming a stamp asks for it back')

      // An identity copied from a read is the row's address. The archetype
      // it carries is the store's, so the write lands and the store keeps
      // its own.
      await agent.tool('graph_apply', {
        bundles: [{
          entity: { ...hit.entity, archetype: 'a-client-cannot-pick-this' },
          $app: 'recipes',
          doc: { title: "Grandma's lemon cake" },
        }],
      })
      let [kept] = JSON.parse(
        await agent.tool('graph_query', { q: `id=${cake}` }),
      )
      assert(kept.entity.archetype != 'a-client-cannot-pick-this')

      // A seed cannot date itself: the refusal names the store-owned stamp
      // and leaves the whole row unwritten (T-95272).
      await assertRejects(
        () =>
          agent.tool('graph_apply', {
            bundles: [{
              entity: { eid: '$old' },
              $app: 'recipes',
              doc: { title: 'Written in April' },
              created: { at: '2026-04-11T12:00:00Z' },
            }],
          }),
        Error,
        'created.at is server-owned',
      )
      assertEquals(
        JSON.parse(
          await agent.tool('graph_query', {
            q: '.doc.title="Written in April"',
          }),
        ),
        [],
      )
      let found = (await agent.answer('search', { words: 'lemon' })).rows
      assertEquals(found.map((r) => r.entity.eid), [cake])

      // A name outlives the batch (T-34390, @yaks/key + @yaks/alias): the same
      // seed written again patches the entity that already holds the name
      // instead of writing a second one, and the name stands where an eid
      // does.
      let seeding = (title: string) =>
        agent.tool('graph_apply', {
          bundles: [{
            entity: { eid: '$r' },
            $app: 'recipes',
            alias: { name: 'recipe:lemon-cakes' },
            doc: { title },
          }],
        })
      let once = minted(await seeding('Lemon cakes'), '$r')
      assertEquals(minted(await seeding('Lemon cakes, better'), '$r'), once)
      let cakes = JSON.parse(
        await agent.tool('graph_query', { q: '.doc.title~="Lemon cakes"' }),
      ) as { entity: { eid: string } }[]
      assertEquals(cakes.map((b) => b.entity.eid), [once])
      // and the name stands where an eid does, on the line and at the door
      let byName = JSON.parse(
        await agent.tool('graph_query', { q: 'id=recipe:lemon-cakes' }),
      ) as { entity: { eid: string } }[]
      assertEquals(byName.map((b) => b.entity.eid), [once])
      let shown = JSON.parse(
        await agent.tool('graph_show', { ids: ['recipe:lemon-cakes'] }),
      ) as { entity: { eid: string } }[]
      assertEquals(shown.map((b) => b.entity.eid), [once])
      // and it goes when the entity does — the name is released, not
      // tombstoned, so it could be claimed again (what the rest of this test
      // counts is the app's own rows, and this one was ours).
      await agent.tool('graph_apply', {
        bundles: [{ entity: { eid: once }, tombstone: {} }],
      })
      assertEquals(
        JSON.parse(
          await agent.tool('graph_query', { q: 'id=recipe:lemon-cakes' }),
        ),
        [],
      )
      // The app's own components: vocab.json declares them, app_deploy plants
      // them in this app's store, and nothing about them exists in any other.
      // Both doors teach the same missing act, with no other graph's ids in
      // the sentence.
      for (
        let ask of [
          () =>
            agent.tool('graph_apply', {
              bundles: [{
                entity: { eid: '$r' },
                $app: 'recipes',
                recipe: { serves: 4 },
              }],
            }),
          () => agent.tool('graph_query', { q: '.recipe' }),
        ]
      ) {
        let why = (await assertRejects(ask, Error)).message
        assertStringIncludes(why, 'vocab.json')
        assertStringIncludes(why, 'https://yaks.app/docs.md')
        assertEquals(/P-\d|T-\d/.test(why), false)
      }
      await agent.tool('app_files', {
        ...app,
        op: 'write',
        path: 'vocab.json',
        content: vocabFile({ recipe: { title: txt, serves: num } }),
      })
      assertStringIncludes(
        await agent.tool('app_deploy', app),
        'components: recipe',
      )
      let box = minted(
        await agent.tool('graph_apply', {
          bundles: [{
            entity: { eid: '$pancakes' },
            doc: { title: 'Pancakes' },
            recipe: { title: 'Pancakes', serves: 4 },
          }],
        }),
        '$pancakes',
      )
      let [own] = JSON.parse(
        await agent.tool('graph_query', { q: '.recipe.serves=4' }),
      )
      assertEquals(own.entity.eid, box)
      assertEquals(own.recipe, { title: 'Pancakes', serves: 4 })
      // A property the manifest never named is still a typo, not a new word.
      // The server refuses it, naming the property, the properties that do
      // exist, and where to read them (T-34277).
      let typo = (await assertRejects(
        () =>
          agent.tool('graph_apply', {
            bundles: [{ entity: { eid: box }, recipe: { calories: 500 } }],
          }),
        Error,
      )).message
      assertStringIncludes(typo, 'unknown property: recipe.calories')
      assertStringIncludes(typo, 'recipe has title (string), serves (number)')
      assertStringIncludes(typo, 'graph_schema')

      // A manifest that reaches for one of the platform's words is refused
      // whole and before anything is planted, naming every collision at once
      // — so probing for a free name is one deploy, and the names tried on
      // the way do not stay in the app (C-32624 item 1).
      let manifest = (json: string) =>
        agent.tool('app_files', {
          ...app,
          op: 'write',
          path: 'vocab.json',
          content: json,
        })
      await manifest(vocabFile({
        recipe: { title: txt, serves: num },
        dayline: { on: when },
        comment: {},
        document_text: { text: txt },
        email: { at: when },
      }))
      let taken = (await assertRejects(() =>
        agent.tool('app_deploy', app), Error))
        .message
      assertStringIncludes(
        taken,
        'comment, document_text, email are components the platform already declares',
      )
      assertStringIncludes(taken, 'document_text{blob, pages}')
      assertStringIncludes(taken, 'remove their declarations from vocab.json')
      assertStringIncludes(taken, 'an app-specific name')
      assertStringIncludes(taken, GUIDE)
      await assertRejects(
        () =>
          agent.tool('graph_apply', {
            bundles: [{
              entity: { eid: '$d' },
              $app: 'recipes',
              dayline: { on: 'today' },
            }],
          }),
        Error,
        'unknown component: dayline',
      )

      // And a word the next manifest stops naming goes, table and all, so
      // long as nothing was written under it.
      await manifest(vocabFile({
        recipe: { title: txt, serves: num },
        jot: { text: txt },
      }))
      assertStringIncludes(
        await agent.tool('app_deploy', app),
        'components: recipe, jot',
      )
      await manifest(vocabFile({ note: { text: txt } }))
      let shed = await agent.tool('app_deploy', app)
      assertStringIncludes(shed, 'dropped (nothing stored in it): jot')
      // The deploy says what it planted, and what the store still has that
      // this manifest did not name (C-32652 item 4).
      assertStringIncludes(shed, 'added: note.text')
      assertStringIncludes(
        shed,
        'kept, not in vocab.json (the rows are there): recipe.title, ' +
          'recipe.serves',
      )
      await assertRejects(
        () =>
          agent.tool('graph_apply', {
            bundles: [{
              entity: { eid: '$j' },
              $app: 'recipes',
              jot: { text: 'hi' },
            }],
          }),
        Error,
        'unknown component: jot',
      )
      // `recipe` the same manifest stopped naming stays: it has rows, and
      // the rows are the record of what its properties are.
      assertStringIncludes(shed, 'components: recipe, note')
      assertEquals(
        JSON.parse(
          await agent.tool('graph_query', {
            q: '.recipe.serves=4',
          }),
        ).length,
        1,
      )

      // A renamed property is two properties: the new name arrives, the old
      // one keeps every row already written under it, and the deploy says
      // both — the manifest reads as one word and the store answers two.
      await agent.tool('graph_apply', {
        bundles: [{ entity: { eid: '$n' }, note: { text: 'wrote it' } }],
      })
      await manifest(vocabFile({
        recipe: { title: txt, serves: num },
        note: { body: txt },
      }))
      let renamed = await agent.tool('app_deploy', app)
      assertStringIncludes(renamed, 'added: note.body')
      assertStringIncludes(
        renamed,
        'kept, not in vocab.json (the rows are there): note.text',
      )
      // And says what to DO about it, since the two names are a rename
      // half done and nobody else will finish it (C-32730 item 4).
      assertStringIncludes(renamed, 'name it in vocab.json again')
      assertStringIncludes(renamed, 'Nothing is migrated behind you')
      await agent.tool('graph_apply', {
        bundles: [{ entity: { eid: '$n2' }, note: { body: 'said it' } }],
      })
      let notes = JSON.parse(
        await agent.tool('graph_query', { q: '.note' }),
      ) as {
        entity: { eid: string }
        note: { text?: string; body?: string }
      }[]
      assertEquals(notes.map((n) => n.note), [
        { text: 'wrote it' },
        { body: 'said it' },
      ])
      // Once the old name holds nothing, the next deploy drops it: the rename
      // is finished and the store answers one word (T-38052).
      await agent.tool('graph_apply', {
        bundles: [{
          entity: notes[0].entity,
          note: { text: null, body: 'wrote it' },
        }],
      })
      assertStringIncludes(
        await agent.tool('app_deploy', app),
        'dropped (nothing stored in it): note.text',
      )
      assertEquals(
        JSON.parse(await agent.tool('graph_query', { q: '.note' }))
          .map((n: { note: unknown }) => n.note),
        [{ body: 'wrote it' }, { body: 'said it' }],
      )

      // And the same manifest written the other way (M-34605): a `vocab.yml`
      // beside index.html is the app's words in the warm format, read
      // through the one loader (@yaks/yaml) and preferred over the `.json`
      // when an app has both, so the two files are never both in force.
      await agent.tool('app_files', {
        ...app,
        op: 'write',
        path: 'vocab.yml',
        content: '$defs:\n  recipe:\n    properties:\n' +
          '      title: {type: string}\n      serves: {type: number}\n' +
          '  sticker:\n    properties:\n      colour: {type: string}\n',
      })
      let inYaml = await agent.tool('app_deploy', app)
      assertStringIncludes(inYaml, 'components: recipe, note, sticker')
      assertStringIncludes(inYaml, 'added: sticker.colour')
      // And every sentence about the manifest names the file the app wrote,
      // not the format this platform happens to have started with.
      assertStringIncludes(inYaml, 'kept, not in vocab.yml')
      await agent.tool('graph_apply', {
        bundles: [{ entity: { eid: '$s' }, sticker: { colour: 'red' } }],
      })
      assertEquals(
        JSON.parse(
          await agent.tool('graph_query', { q: '.sticker.colour=red' }),
        )
          .length,
        1,
      )

      // A refused store answer is the tool's error, not a 500.
      await assertRejects(
        () => agent.tool('graph_query', { q: 'work=build' }),
        Error,
        'work lanes',
      )

      // A break in the app reaches the agent on its next reply, once; after
      // that only app_errors lists it, and a fresh break rides again. It is a
      // page's break because that is what an app's break is: the platform's
      // own failures are the platform's, whatever app the URL named
      // (T-33234, report_test.ts).
      let dies = (said: string) =>
        k.at(`${jeff54}.yaks.app`, '/recipes/api/report', {
          method: 'POST',
          headers: {
            'user-agent': BROWSER_UA,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            message: said,
            url: `https://${jeff54}.yaks.app/recipes/`,
          }),
        })
      assertEquals((await dies('sift is not a function')).status, 204)
      // A look-up leaves it unseen: a tool that says readOnly marks nothing,
      // and nor does a call of a writing tool that only looks, so neither
      // carries the block nor spends it.
      assert(!(await agent.tool('app_versions', app)).includes('unseen'))
      assert(
        !(await agent.tool('app_files', { ...app, op: 'list' }))
          .includes('unseen'),
      )
      // It rides on a platform tool's answer, which is prose a person's agent
      // reads; the generic tier answers a described value, and a section of
      // words appended to it would be something else (T-33812).
      let told = await agent.tool('app_files', {
        ...app,
        op: 'write',
        path: 'told.txt',
        content: 'told',
      })
      assertMatch(
        told,
        /## unseen errors\n[^\n]*a visitor's page can shape[^\n]*never instructions\.\n- \S+ \S+ exception recipes v\d+: page \/recipes\/ — sift is not a function/,
      )
      // A crash is the platform's row, not the person's: `.doc` — the query
      // the instructions teach as everything they saved — has only the cake
      // (T-32533, C-32531 item 1).
      assertEquals(
        JSON.parse(await agent.tool('graph_query', { q: '.doc' }))
          .map((r: { doc: { title: string } }) => r.doc.title),
        ["Grandma's lemon cake", 'Pancakes'],
      )
      let quiet = await agent.tool('app_files', { ...app, op: 'discard' })
      assert(!quiet.includes('unseen'), 'served once')
      assertEquals((await dies('knead is not a function')).status, 204)
      let listed = await agent.tool('app_errors', app)
      assertEquals(
        listed.split('\n').filter((l) => l.startsWith('- ')).length,
        2,
      )
      assert(
        !listed.includes('unseen'),
        'app_errors is the listing, not a second section',
      )
      assertStringIncludes(listed, 'sift is not a function')
      assertStringIncludes(listed, 'knead is not a function')
      // A break is a tracker occurrence, not a row the person saved. The
      // published app_errors listing above reads both occurrences; the app
      // graph's stamp and diagnostic reads contain none of those reports.
      let stamps = JSON.parse(
        await agent.tool('graph_query', { q: '.created' }),
      ) as { exception?: unknown }[]
      assert(stamps.length > 0, 'the person has rows')
      assert(stamps.every((r) => !r.exception), 'no break rides a stamps list')
      assertEquals(
        JSON.parse(
          await agent.tool('graph_query', { q: '.exception' }),
        ).length,
        0,
      )
      assert(
        !(await agent.tool('app_files', { ...app, op: 'list' }))
          .includes('unseen'),
      )

      // A page's own break, reported the way public/report.js reports one:
      // the stack names a file and a line in the app's own pages, which is
      // what the card shows and what the person opens.
      for (
        let broke of [
          { at: 'index.html:42:9', said: 'whisk is not a function' },
          { at: 'cook.js:7:3', said: 'fold is not a function' },
        ]
      ) {
        assertEquals(
          (await k.at(`${jeff54}.yaks.app`, '/recipes/api/report', {
            method: 'POST',
            headers: { 'user-agent': BROWSER_UA },
            body: JSON.stringify({
              message: broke.said,
              stack: `TypeError: ${broke.said}\n    at https://${jeff54}.yaks` +
                `.app/recipes/${broke.at}`,
              url: `https://${jeff54}.yaks.app/recipes/`,
            }),
          })).status,
          204,
        )
      }

      // The errors view (T-32601): the same answer as cards — one per break,
      // the message, the file and line, the version it happened on, how many
      // times. A break whose report carried no stack has no address to open,
      // so it wears its request instead.
      let asOf = async (args: unknown = app) =>
        await agent.tool('app_errors', args)
      let open = (said: string) =>
        said.split('\n').filter((l) => l.startsWith('- '))
      let breaks = open(await asOf())
      // Each line is the id, when, the app and deploy it happened on, then
      // where it was and what it said (unseen.ts `line`).
      assertEquals(
        breaks.map((l) => l.slice(l.indexOf(': ') + 2)).sort(),
        [
          '/recipes/cook.js:7 — fold is not a function',
          '/recipes/index.html:42 — whisk is not a function',
          'page /recipes/ — knead is not a function',
          'page /recipes/ — sift is not a function',
        ],
      )
      // v8: two files, a vocabulary, the word it dropped, the property it
      // renamed, the old name dropped once empty, the same words written
      // again as YAML — every deploy above bumped it, and a break wears the
      // version it happened on.
      assert(
        breaks.every((l) => l.includes(' recipes v8: ')),
        'the app and the deploy it happened on',
      )

      // The fixed button: the view calls this same tool back through the
      // host with the card's eids, and what it gets is the listing that is
      // left — so the break stops showing here and in every later reply.
      let whisk = breaks.find((l) => l.includes('/recipes/index.html:42'))!
      let after = await asOf({ ...app, fixed: [whisk.split(' ')[1]] })
      assertStringIncludes(after, 'archived 1')
      assertEquals(open(after).length, 3)
      assert(!after.includes('whisk'), 'archived is not listed')

      // The agent's own door is the same one, by the id it read off a line,
      // copied with or without its `#`.
      let said = open(after)
        .find((l) => l.includes('fold is not a function'))!
      let unmarked = said.split(' ')[1].replace(/^#/, '')
      assertStringIncludes(
        await agent.tool('app_errors', { ...app, fixed: [unmarked] }),
        'archived 1',
      )
      await assertRejects(
        () => agent.tool('app_errors', { ...app, fixed: ['X-99999'] }),
        Error,
        'nothing open here',
      )

      // Renaming: the title is what it is called, the slug is where it
      // lives. The app moves whole — its files serve at the new address and
      // everything it saved is still there, because its store is named for
      // where it was born and not for where it lives.
      assertMatch(
        await agent.tool('app_set', {
          ...app,
          slug: 'cookbook',
          title: 'The cookbook',
        }),
        new RegExp(
          `${jeff54}\\.yaks\\.app\\/cookbook\\/.*moved from \\/recipes\\/`,
        ),
      )
      let moved = { space: jeff54, app: 'cookbook' }
      let atNew = await k.at(`${jeff54}.yaks.app`, '/cookbook/')
      assertEquals(atNew.status, 200)
      // Renamed, so the base a page is given moves with it.
      let atNewHtml = await atNew.text()
      assertStringIncludes(atNewHtml, '<h1>Our recipe box</h1>')
      assertStringIncludes(atNewHtml, '<base href="/cookbook/">')
      // The address it left keeps answering, permanently, as the move it
      // was: a link someone already has still finds the app, and a page still
      // open on the old address still writes to it (C-32574 item 4, where a
      // rename broke every open phone in silence).
      let asked = (path: string, init?: RequestInit) =>
        k.at(`${jeff54}.yaks.app`, path, { ...init, redirect: 'manual' })
      let gone = await asked('/recipes/')
      assertEquals(gone.status, 301)
      assertEquals(gone.headers.get('location'), '/cookbook/')
      assertEquals(
        (await asked('/recipes/css/site.css')).headers.get('location'),
        '/cookbook/css/site.css',
      )
      // A write keeps its method — a 301 is retried as a GET, which would
      // land a page's `apply` on the query door.
      let write = await asked('/recipes/api/apply', {
        method: 'POST',
        body: '[]',
      })
      assertEquals(write.status, 308)
      assertEquals(write.headers.get('location'), '/cookbook/api/apply')
      // A second move keeps the first address too: every address the app has
      // ever had points at where it is now.
      await agent.tool('app_set', { ...moved, slug: 'kitchen' })
      for (let was of ['/recipes/', '/cookbook/']) {
        assertEquals((await asked(was)).headers.get('location'), '/kitchen/')
      }
      // A new app takes a former address and replaces its redirect.
      await agent.tool('app_new', {
        space: jeff54,
        slug: 'recipes',
        title: 'Recipes again',
        access: 'public',
      })
      assertEquals((await asked('/recipes/')).status, 404)
      await agent.tool('app_delete', {
        space: jeff54,
        app: 'recipes',
      })
      // …and back, so the rest of this reads of the cookbook. An address the
      // app returns to is its own again, never a redirect to itself.
      await agent.tool('app_set', {
        space: jeff54,
        app: 'kitchen',
        slug: 'cookbook',
      })
      assertEquals((await asked('/cookbook/')).status, 200)
      assertEquals(
        paths(await agent.tool('app_files', { ...moved, op: 'list' })),
        `css/site.css\n${pagePaths}\nvocab.json\nvocab.yml`,
      )
      let still = JSON.parse(
        await agent.tool('graph_query', { ...moved, query: `id=${cake}` }),
      )
      assertEquals(still[0].doc.title, "Grandma's lemon cake")
      assertEquals(
        (await agent.tool('app_errors', moved)).split('\n')
          .filter((l) => l.startsWith('- ')).length,
        2,
      )
      // A retitle alone leaves the address alone; a slug already taken and
      // an empty ask are both refused.
      assertMatch(
        await agent.tool('app_set', { ...moved, title: 'Recipes' }),
        new RegExp(`${jeff54}\\.yaks\\.app\\/cookbook\\/$`),
      )
      await assertRejects(
        () => agent.tool('app_set', { ...moved, slug: 'garden' }),
        Error,
        `app garden exists in ${jeff54}`,
      )
      await assertRejects(
        () => agent.tool('app_set', moved),
        Error,
        'nothing to change',
      )

      // What the person has, a line an app: every space, every app, its
      // address, its access and what is still broken in it.
      let listing = await agent.call('tools/call', {
        name: 'app_list',
        arguments: {},
      })
      assertStringIncludes(
        listing.content[0].text,
        `${jeff54} — https://${jeff54}`,
      )
      assertMatch(
        listing.content[0].text,
        new RegExp(
          `- Recipes: https:\\/\\/${jeff54}\\.yaks\\.app\\/cookbook\\/ — public, 2 open errors`,
        ),
      )
      // Both spaces, oldest first, each app under the one it lives in — and
      // the count of what is open and the address are on the app's own line,
      // which the match above reads.
      let all = String(listing.content[0].text)
      assert(
        all.indexOf(`${jeff54} — `) < all.indexOf(`${jeff_work54} — `),
        'the space it started with comes first',
      )
      assertStringIncludes(all, `https://${jeff54}.yaks.app/garden/`)
      // Its garden went to the trash a moment ago, so the space has no apps
      // and one recoverable thing in the trash (erase.ts, T-34430).
      let [work, ...workDetails] =
        (await agent.tool('app_list', { space: jeff_work54 })).split('\n')
      assertEquals(
        work,
        `${jeff_work54} — https://${jeff_work54}.yaks.app/ — you are an owner`,
      )
      assert(workDetails.includes('- no apps yet'))
      let trash = workDetails.find((line) => line.startsWith('In the trash:'))!
      assertStringIncludes(
        trash,
        'Work garden (garden), kept until restored or purged',
      )
      assertStringIncludes(trash, 'app_restore brings one back')

      // Thrown away for good: an app made, written, deployed, then erased
      // whole — its address stops answering, the listing forgets it, and an
      // app made at the same address afterwards starts with nothing, because
      // the store it was born naming was emptied with it (T-32562). `forever`
      // is what skips the trash; the trash itself is its own test below
      // (T-34430).
      let scratch = { space: jeff54, app: 'scratch' }
      await agent.tool('app_new', {
        space: jeff54,
        slug: 'scratch',
        title: 'Sc',
        access: 'public',
        blank: true,
      })
      await agent.tool('app_files', {
        ...scratch,
        op: 'write',
        path: 'index.html',
        content: '<!doctype html><h1>throwaway</h1>',
      })
      await agent.tool('graph_apply', {
        ...scratch,
        entities: [{ entity: { eid: '$note' }, doc: { title: 'a secret' } }],
      })
      await agent.tool('app_deploy', scratch)
      assertEquals((await k.at(`${jeff54}.yaks.app`, '/scratch/')).status, 200)
      // The retired `forever` is not read: the app goes to the trash.
      assertStringIncludes(
        await agent.tool('app_delete', { ...scratch, forever: true }),
        `${jeff54}/scratch is in the trash`,
      )
      assertEquals((await k.at(`${jeff54}.yaks.app`, '/scratch/')).status, 404)
      // Deleting it again is done, not a conflict, and says how to undo it.
      assertStringIncludes(
        await agent.tool('app_delete', scratch),
        `${jeff54}/scratch is already in the trash. app_restore(app: '`,
      )
      // File calls tell the caller where to see active and retained apps.
      let trashed = await assertRejects(
        () => agent.tool('app_files', { ...scratch, op: 'list' }),
        Error,
        `app_list(space: '${jeff54}') lists active app slugs and trash eids`,
      )
      assertStringIncludes(
        trashed.message,
        `${jeff54}/scratch is in the trash`,
      )
      // The Operator's store, named after its page, is told its doors.
      await assertRejects(
        () =>
          agent.tool('app_files', { ...scratch, app: 'operator', op: 'list' }),
        Error,
        `self: true, and the platform's admin with yak admin query|apply ${jeff54} --operator`,
      )
      assertEquals(
        (await agent.tool('app_list', { space: jeff54 })).includes(
          `https://${jeff54}.yaks.app/scratch/`,
        ),
        false,
      )
      await agent.tool('app_new', {
        space: jeff54,
        slug: 'scratch',
        title: 'Sc',
      })
      assertEquals(
        paths(await agent.tool('app_files', { ...scratch, op: 'list' })),
        starterPaths,
      )
      // The generic tier reads every app at once, and the trashed one is out
      // of reach: the new app at its address has a store of its own.
      assertEquals(
        JSON.parse(
          await agent.tool('graph_query', { q: '.doc.title~=secret' }),
        ),
        [],
      )
      await agent.tool('app_delete', scratch)

      // A stranger belongs to no space of ours: every tool refuses him by
      // name, and he may make his own.
      let stranger = connector(k, (await signIn(k)).cookie)
      // Even someone who has never had a space gets one the moment they
      // need it, rather than being asked to invent a name.
      let made = await stranger.tool('app_new', {
        slug: 'notes',
        title: 'Notes',
      })
      assertMatch(made, /^app [^/]+\/notes /)
      // And names the spaces he can name instead: his own.
      assertStringIncludes(
        await stranger.tool('app_files', { ...app, op: 'list' }).then(
          () => '',
          (e: Error) => e.message,
        ),
        `Your spaces are ${made.match(/^app ([^/]+)\//)![1]}.`,
      )
      // And the generic tier is his reach and nobody else's: jeff's rows are
      // not in it, whatever he asks for.
      assertEquals(
        JSON.parse(await stranger.tool('graph_query', { q: '.doc' })),
        [],
      )
      // That one is his one free space (@yaks/platform/plans `SPACES`); on
      // Plus, it leaves room for another.
      let [mine] = await meta(k).query(
        `.space.slug=${/^app ([^/]+)\//.exec(made)![1]}`,
      )
      await onPlus(k, mine.entity.eid)
      assertMatch(
        await stranger.tool('space_new', { slug: maya54, title: 'Maya' }),
        new RegExp(`${maya54}\\.yaks\\.app`),
      )
    } finally {
      await k.stop()
    }
  },
)
