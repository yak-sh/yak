// What the connector offers before anything is made: its tools, guides and
// prompts, through the whole kernel (probe.ts `kernel`).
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
import { connector, kernel, meta, signedIn } from './probe.ts'
import { PAGES, uriOf } from '../../plugins/yaks-app/guide.ts'
import { PROMPTS } from '../../plugins/yaks-app/prompts.ts'
import { facing, GUIDE } from './mcp-probe.ts'

test(
  'the connector lists its tools, guides and prompts, and answers no stranger',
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
    } finally {
      await k.stop()
    }
  },
)
