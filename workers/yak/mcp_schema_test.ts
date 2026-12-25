// The connector through the whole kernel (probe.ts `kernel`), by subject.
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import { Ajv } from 'ajv'
import { test, until } from '@yaks/testing'
import type { KindDecl } from '@yaks/vocab'
import {
  accepted,
  argsIn,
  commandsOf,
  connector,
  kernel,
  num,
  rowsOf,
  seed,
  txt,
  unique,
  vocabFile,
} from './probe.ts'
import { hearing, HELLO } from './mcp-probe.ts'

test('tool discovery exposes argument bounds and call guidance', async () => {
  let k = await kernel()
  try {
    let agent = connector(k, (await k.account()).cookie)
    let { tools } = await agent.call('tools/list')
    let ajv = new Ajv({ strict: false })
    let fits = (name: string) =>
      ajv.compile(
        tools.find((t: { name: string }) => t.name == name).inputSchema,
      )
    let space = fits('space_set')
    let preview = fits('app_preview')
    let grant = fits('grant')
    for (let visitors of [0, 100]) assert(space({ visitors }))
    for (let visitors of [-1, 101]) assert(!space({ visitors }))
    for (let wait of [0, 3000, 3001]) {
      assert(preview({ app: 'preview', wait, steps: [{ wait }] }))
    }
    assert(!preview({ app: 'preview', wait: '500' }))
    assert(!preview({ app: 'preview', steps: [{ wait: '500' }] }))
    assert(grant({ hours: 0.5 }))
    assert(grant({ hours: 24 }))
    assert(!grant({ hours: 0 }))
    assert(!grant({ hours: 25 }))
    assert(grant({ revoke: 'expired', hours: 25 }))
    await assertRejects(() => agent.tool('grant', { hours: 25 }), Error, '24')

    let publish = fits('app_publish')
    assert(publish({ price: 4.99 }))
    assert(!publish({ price: 0 }))
    assert(publish({ skill: 'recipes', price: 0 }))

    for (let name of ['store_inspect', 'store_writes', 'store_retry']) {
      let store = fits(name)
      assert(store({ app: 'preview', seq: Number.MAX_SAFE_INTEGER }))
      assert(!store({ app: 'preview', seq: Number.MAX_SAFE_INTEGER + 1 }))
    }
    let ownerInspection = fits('store_inspect')
    let adminInspection = fits('admin_store_inspect')
    let inspection = { space: 'notes', app: 'daily', seq: 1 }
    assert(ownerInspection(inspection))
    assert(adminInspection(inspection))
    let roster = tools as {
      name: string
      description: string
      inputSchema: { properties: Record<string, { description?: string }> }
    }[]
    assertStringIncludes(
      roster.find((t) => t.name == 'admin_store_inspect')!.description,
      'use store_inspect with the same arguments',
    )
    let numbers = roster.find((t) => t.name == 'number_status')!
    assertStringIncludes(
      numbers.description,
      'Leave number out to list the numbers the space holds',
    )
    assertStringIncludes(
      numbers.inputSchema.properties.number.description!,
      'held by this space',
    )
    assert(fits(numbers.name)({ space: 'notes' }))
    let deploy = fits('app_deploy')
    assert(deploy({ app: 'preview', base: 0 }))
    assert(!deploy({ app: 'preview', base: Number.MAX_SAFE_INTEGER + 1 }))
    assert(!deploy({ app: 'preview', base: 0, repair_vocab: '{}' }))
    assert(deploy({ app: 'preview', base: 1, repair_vocab: '{}' }))
  } finally {
    await k.stop()
  }
})

// An app's own tools (T-32685, T-38021): `$defs` entries of its vocab.json
// marked `"tool": true`, planted by the same deploy, called at the same door as `<app>__<tool>` — and doing
// through it exactly what the caller could do on the app's own page.
test('an app declares its own commands, and command runs them', async () => {
  let k = await kernel()
  try {
    let jeff = await k.account()
    let agent = connector(k, jeff.cookie)
    let space = /https:\/\/([a-z0-9-]+)\.yaks\.app/
      .exec(
        await agent.tool('app_new', {
          blank: true,
          slug: 'runs',
          title: 'Run club',
        }),
      )![
        1
      ]
    let app = { space, app: 'runs' }
    let jogs = { jog: { who: txt, miles: num } }
    await agent.tool('app_files', {
      ...app,
      files: [
        {
          path: 'vocab.json',
          content: vocabFile(jogs, {
            log_run: {
              title: 'Log a run for the club leaderboard',
              input: { who: txt, miles: num },
              required: ['who', 'miles'],
              options: { positional: ['who', 'miles'], short: { m: 'miles' } },
              apply: {
                entity: { eid: '$run' },
                jog: { who: '$who', miles: '$miles' },
              },
            },
            leaderboard: {
              title: 'Query the leaderboard',
              description: 'Every run so far',
              query: '.jog&.created',
              // The page the answer draws itself in (T-32687).
              view: 'leaderboard.html',
            },
          }),
        },
        {
          path: 'leaderboard.html',
          content: '<!doctype html><html><head>' +
            '<link rel="stylesheet" href="./style.css" /></head>' +
            '<body><ol id=board></ol></body></html>',
        },
        { path: 'style.css', content: 'ol { margin: 0 }' },
        // A page in the same app that no tool names: this door is not a way
        // to read an app's files.
        { path: 'secret.html', content: '<!doctype html><p>not a view' },
      ],
    })
    let deployed = await agent.tool('app_deploy', app)
    assertStringIncludes(deployed, 'commands: log_run, leaderboard')
    assertStringIncludes(deployed, 'components: jog')
    // A component that says nothing of itself is named, and nothing refused.
    assertStringIncludes(deployed, 'no description yet: jog')

    // What the app can be asked to do, said by the one fixed tool (T-34541):
    // the commands, the app each belongs to, and the arguments each takes.
    let commands = (args: Record<string, unknown> = {}) =>
      commandsOf(agent, args)
    let all = await commands()
    // The two it declared, and the two its `jog` is worth (@yaks/connector/app-commands).
    assertEquals(all.map((c) => c.name), [
      'log_run',
      'leaderboard',
      'add_jog',
      'find_jog',
    ])
    assertEquals(new Set(all.map((c) => c.at)), new Set([`${space}/runs`]))
    let log = all.find((c) => c.name == 'log_run')!
    assertStringIncludes(log.description, 'Log a run for the club leaderboard')
    // The app's title and address ride in the description: a slug is not what
    // the person called it, and a model choosing reads the words.
    assertStringIncludes(log.description, 'Run club')
    assertStringIncludes(log.description, `${space}.yaks.app/runs/`)
    // Its arguments, as the JSON Schema `command` fills `args` by.
    assertEquals(argsIn(log), { all: ['who', 'miles'], need: ['who', 'miles'] })
    assertEquals(log.positional, ['who', 'miles'])
    assertEquals(
      (log.input as { properties: { miles: unknown } }).properties.miles,
      { ...num, short: 'm' },
    )
    assert(!log.readOnly, 'logging a run is a write')

    // The app's own MCP App view (T-32687): the command names the page, the
    // door serves it out of the app's own files under the profile, and a
    // `<base>` at the app's address keeps the stylesheet beside it working.
    let view = `ui://${space}/runs/leaderboard.html`
    let board0 = all.find((c) => c.name == 'leaderboard')!
    assertStringIncludes(board0.description, 'Every run so far')
    assert(board0.readOnly, 'a leaderboard only reads')
    let listed = (await agent.call('resources/list')).resources
      .find((r: { uri: string }) => r.uri == view)
    assertEquals(listed.mimeType, 'text/html;profile=mcp-app')
    assertEquals(listed._meta.ui.csp.baseUriDomains, [
      `https://${space}.yaks.app`,
    ])
    let page = (await agent.call('resources/read', { uri: view })).contents[0]
    assertEquals(page.mimeType, 'text/html;profile=mcp-app')
    assertStringIncludes(
      page.text,
      `<head><base href="https://${space}.yaks.app/runs/">`,
    )
    assertStringIncludes(page.text, './style.css')
    assertEquals(page._meta.ui.csp.resourceDomains, [
      `https://${space}.yaks.app`,
    ])
    // Only the OpenAI compatibility key selects a custom sandbox origin.
    // Portable hosts use their default; CSP still permits the app's assets.
    for (let said of [listed, page]) {
      assertEquals(said._meta.ui.domain, undefined)
      assertEquals(
        said._meta['openai/widgetDomain'],
        `https://${space}.yaks.app`,
      )
      assertEquals(said._meta['openai/widgetCSP'].resource_domains, [
        `https://${space}.yaks.app`,
      ])
    }
    // A page nobody declared, and an app nobody has: the same answer.
    for (
      let missing of [`ui://${space}/runs/secret.html`, 'ui://no/runs/x.html']
    ) {
      await assertRejects(
        () => agent.call('resources/read', { uri: missing }),
        Error,
        'not found',
      )
    }

    // The call is a page's gesture: the row lands in the app's own store,
    // typed by the declared input, and says who wrote it.
    let wrote = await agent.tool('command', {
      name: 'log_run',
      args: { who: 'Ada', miles: 5 },
    })
    assertStringIncludes(wrote, 'log_run: wrote 1 entity')
    type Run = {
      jog: { who: string; miles: number }
      created: { by: { eid: string; name: string } }
    }
    let rows = JSON.parse(
      await agent.tool('graph_query', { q: '.jog&.created' }),
    ) as Run[]
    assertEquals(rows.length, 1)
    assertEquals(rows[0].jog, { who: 'Ada', miles: 5 })
    // Who wrote it, by name: a reference to somebody the store knows answers
    // `{eid, name}`, so the leaderboard a view draws from its one query says
    // who ran instead of "someone" (C-32730 item 5).
    assertEquals(rows[0].created.by, { eid: jeff.person, name: jeff.name })
    // And the read half answers the listing a page gets — the same byline,
    // through the declared tool's own query.
    let board = await agent.answer('command', { name: 'leaderboard' })
    assertStringIncludes(board.text, 'leaderboard: 1 row')
    assertStringIncludes(board.text, '**jog\\.who**: `"Ada"`')
    // The rows ride as data beside the sentence, and they still carry who
    // wrote them: a command runs as the person who asked for it.
    assertEquals(rowsOf<Run>(board)[0].created.by, {
      eid: jeff.person,
      name: jeff.name,
    })
    // And the reply carries that answer as what it IS: a tool answers bundles,
    // so the words are one bundle's `content{body}` and the bundle says which
    // call it came from. An app's own declared command goes down the same path
    // as every other tool here, and this is where that shows.
    let reply = await agent.call('tools/call', {
      name: 'command',
      arguments: { name: 'leaderboard' },
    })
    let answer = reply.structuredContent.result as {
      content: { body: string }
      output: { source: string }
    }[]
    assertEquals(answer.length, 1)
    assertEquals(answer[0].content.body, reply.content[0].text)
    assert(answer[0].output.source, 'the call it answered')
    // An argument the command declared and the call left out is refused by
    // the declaration, naming the argument, and no half-written row lands.
    let short = await assertRejects(
      () => agent.tool('command', { name: 'log_run', args: { who: 'Ada' } }),
      Error,
    )
    assertStringIncludes(short.message, 'miles')
    // A command nobody declared says what there is instead of nothing: the
    // list is this person's own, so a model cannot have known it.
    let nope = await assertRejects(
      () => agent.tool('command', { name: 'nope' }),
      Error,
    )
    assertStringIncludes(nope.message, 'no command nope')
    assertStringIncludes(nope.message, `${space}/runs: log_run, leaderboard`)
    assertStringIncludes(nope.message, 'commands lists them')
    // And an app nobody has, named on the call.
    assertStringIncludes(
      (await assertRejects(
        () => agent.tool('command', { app: 'gone', name: 'log_run' }),
        Error,
      )).message,
      'no app gone',
    )

    // Someone who may read this app and not write it: the write tool refuses
    // with the sentence a page would show them, and the read tool answers.
    let maya = await k.account()
    await agent.tool('member_add', {
      space,
      email: maya.email,
      role: 'viewer',
    })
    await accepted(k, maya.email, maya.cookie)
    let hers = connector(k, maya.cookie)
    assertStringIncludes(
      await hers.tool('command', { name: 'leaderboard' }),
      'leaderboard: 1 row',
    )
    await assertRejects(
      () =>
        hers.tool('command', {
          name: 'log_run',
          args: { who: 'Maya', miles: 3 },
        }),
      Error,
      'you can read this app but not change it',
    )

    // A manifest that cannot work is refused at deploy, whole, and the tools
    // the app already had keep answering.
    await agent.tool('app_files', {
      ...app,
      op: 'write',
      path: 'vocab.json',
      content: vocabFile(jogs, {
        bad: {
          description: 'x',
          apply: { jog: { who: '$who' } },
          screen: 'index.html',
        },
      }),
    })
    let why = (await assertRejects(() => agent.tool('app_deploy', app), Error))
      .message
    assertStringIncludes(why, 'bad: screen — a tool says')
    assertStringIncludes(why, 'bad: $who names no input')
    // And a view naming a page nobody deployed: the store holds the words,
    // the app's files hold the pages, so the deploy is where that is caught.
    await agent.tool('app_files', {
      ...app,
      op: 'write',
      path: 'vocab.json',
      content: vocabFile(jogs, {
        board: { description: 'x', query: '.jog', view: 'gone.html' },
      }),
    })
    assertStringIncludes(
      (await assertRejects(() => agent.tool('app_deploy', app), Error)).message,
      "gone.html — a view names a page in this app's own files",
    )
    assertStringIncludes(
      await agent.tool('command', {
        name: 'log_run',
        args: { who: 'Bo', miles: 2 },
      }),
      'wrote 1 entity',
    )
  } finally {
    await k.stop()
  }
})

// The commands a kind is worth (T-34513): an app that declares a `recipe` and
// no tool of its own still has a verb for adding one and a verb for finding
// it, so the next agent the person talks to discovers the app the way it
// discovers anything else here — by asking what the apps in reach can do.
test(
  'a kind an app declares is two commands, with no tool of its own',
  async () => {
    let k = await kernel()
    try {
      let jeff = await k.account()
      let agent = connector(k, jeff.cookie)
      let space = /https:\/\/([a-z0-9-]+)\.yaks\.app/
        .exec(
          await agent.tool('app_new', {
            blank: true,
            slug: 'box',
            title: 'Recipe box',
          }),
        )![
          1
        ]
      let app = { space, app: 'box' }
      await agent.tool('app_files', {
        ...app,
        files: [
          { path: 'index.html', content: '<!doctype html><p>recipes' },
          {
            path: 'vocab.json',
            content: vocabFile({ recipe: { serves: num, cuisine: txt } }),
          },
        ],
      })
      // The deploy says them in the same line it says a declared command's name.
      assertStringIncludes(
        await agent.tool('app_deploy', app),
        'commands: add_recipe, find_recipe',
      )

      // They are ordinary declared commands: the app's title and address on the
      // sentence, and the read half marked read-only.
      let listed = () => commandsOf(agent)
      let all = await listed()
      let add = all.find((t) => t.name == 'add_recipe')!
      let find = all.find((t) => t.name == 'find_recipe')!
      assertStringIncludes(
        add.description,
        `Add a recipe to ${space}/box — Recipe box, an app at ` +
          `${space}.yaks.app/box/`,
      )
      assertStringIncludes(find.description, `Find recipes in ${space}/box.`)
      assert(!add.readOnly, 'adding a recipe writes it')
      assert(find.readOnly, 'finding them does not')
      // The kind's own properties are the arguments, and only the title is owed.
      assertEquals(argsIn(add), {
        all: ['title', 'body', 'alias', 'serves', 'cuisine'],
        need: ['title'],
      })
      // Nothing at all is owed to the find.
      assertEquals(argsIn(find).need, [])
      // The words say what each argument holds as well, for a host whose model
      // reads only the words.
      let words = await agent.tool('commands')
      assertStringIncludes(words, 'add_recipe(title: string, ')
      assertStringIncludes(words, 'serves?: number')

      // Adding writes the row: the kind, the title, the properties given — and
      // the name it answers to afterwards.
      let wrote = await agent.answer('command', {
        name: 'add_recipe',
        args: {
          title: 'Lemon cake',
          body: '3 lemons',
          alias: 'lemon-cake',
          serves: 8,
        },
      })
      // One: a new entity keeps its first name on itself (@yaks/alias). The
      // words name each one the data does.
      assertStringIncludes(wrote.text, 'add_recipe: wrote 1 entity')
      for (let eid of wrote.value?.entities as string[]) {
        assertStringIncludes(wrote.text, eid)
      }
      // A second one with nothing but a title still wears the kind, so the find
      // answers it — and writes no nameless alias.
      await agent.tool('command', {
        name: 'add_recipe',
        args: { title: 'Toast' },
      })
      let found = async (args: Record<string, unknown>) =>
        rowsOf<{ doc: { title: string } }>(
          await agent.answer('command', { name: 'find_recipe', args }),
        )
      assertEquals((await found({})).map((r) => r.doc.title), [
        'Lemon cake',
        'Toast',
      ])
      // A row is said as its data, in the words and as data alike: none of
      // the store's bookkeeping, which a model reads as a field and copies
      // into its next write (T-123989).
      let both = await agent.answer('command', {
        name: 'find_recipe',
        args: {},
      })
      for (let said of [both.text, JSON.stringify(both.value)]) {
        assertEquals(/\$was|archetype/.test(said), false, said)
      }
      // A clause whose argument is left out drops out of the filter line.
      assertEquals((await found({ words: 'lemons' })).map((r) => r.doc.title), [
        'Lemon cake',
      ])
      assertEquals((await found({ serves: 8 })).map((r) => r.doc.title), [
        'Lemon cake',
      ])

      // And a tool of its own taking one of the names takes it over, whole: the
      // app's own sentence and the app's own template, beside the other half
      // still generated for it.
      await agent.tool('app_files', {
        ...app,
        op: 'write',
        path: 'vocab.json',
        content: vocabFile({ recipe: { serves: num, cuisine: txt } }, {
          add_recipe: {
            description: 'Add a recipe the way this box means it',
            input: { title: txt },
            required: ['title'],
            apply: {
              entity: { eid: '$r' },
              doc: { title: '$title' },
              recipe: { cuisine: 'house' },
            },
          },
        }),
      })
      assertStringIncludes(
        await agent.tool('app_deploy', app),
        'commands: add_recipe, find_recipe',
      )
      assertEquals((await listed()).map((t) => t.name), [
        'add_recipe',
        'find_recipe',
      ])
      await agent.tool('command', {
        name: 'add_recipe',
        args: { title: 'Fried rice' },
      })
      assertEquals(
        (await found({ cuisine: 'house' })).map((r) => r.doc.title),
        ['Fried rice'],
      )
    } finally {
      await k.stop()
    }
  },
)

// A manifest declaring `kinds` deploys, and its kind's add writes the shape:
// the `is` component from the arguments, and the `with` one a rule gives it.
test('a kind declared under kinds deploys, and its add writes it whole', async () => {
  let k = await kernel()
  try {
    let agent = connector(k, (await k.account()).cookie)
    await agent.tool('app_new', {
      blank: true,
      slug: 'meals',
      title: 'Meals',
    })
    await agent.tool('app_files', {
      app: 'meals',
      files: [{
        path: 'vocab.json',
        content: JSON.stringify({
          $defs: {
            dish: { properties: { serves: num } },
            tasting: { properties: { stars: num } },
          },
          kinds: {
            meal: { is: ['dish'], with: { doc: true, tasting: { stars: 0 } } },
          },
        }),
      }],
    })
    assertStringIncludes(
      await agent.tool('app_deploy', { app: 'meals' }),
      'commands: add_meal, find_meal',
    )
    await agent.tool('command', {
      app: 'meals',
      name: 'add_meal',
      args: { title: 'Soup night', serves: 4 },
    })
    let [row] = JSON.parse(
      await agent.tool('graph_query', { app: 'meals', q: '.dish&*' }),
    )
    assertEquals(
      [row.kind, row.doc, row.dish, row.tasting],
      ['meal', { title: 'Soup night' }, { serves: 4 }, { stars: 0 }],
    )
  } finally {
    await k.stop()
  }
})

// One roster, for everybody (T-34541). A directory snapshots `tools/list`
// when a connector is submitted and serves that snapshot forever — only
// `tools/call` reaches us — so a list that moves with whose token arrived, or
// with what somebody deployed this morning, is a list the published connector
// can never match. What an app declares is a command instead: `commands` says
// which there are, `command` runs one, and neither name ever moves.
test(
  'the roster is one list for everybody, and apps carry commands',
  async () => {
    let k = await kernel()
    let ear: ReturnType<typeof hearing> | undefined
    try {
      let tools = (comp: string, name: string) =>
        vocabFile({ [comp]: { text: txt } }, {
          [name]: {
            description: `Write a ${comp}`,
            input: { text: txt },
            required: ['text'],
            apply: { [comp]: { text: '$text' } },
          },
        })
      let made = async (
        who: { cookie: string },
        slug: string,
        title: string,
        comp: string,
        name: string,
        access?: string,
      ) => {
        let agent = connector(k, who.cookie)
        let space = /https:\/\/([a-z0-9-]+)\.yaks\.app/
          .exec(
            await agent.tool('app_new', {
              blank: true,
              slug,
              title,
              ...(access ? { access } : {}),
            }),
          )![1]
        await agent.tool('app_files', {
          space,
          app: slug,
          files: [
            { path: 'vocab.json', content: tools(comp, name) },
          ],
        })
        await agent.tool('app_deploy', { space, app: slug })
        return { agent, space }
      }
      let jeff = await k.account()
      let club = await made(jeff, 'runs', 'Run club', 'jog', 'log_run')
      let maya = await k.account()
      await made(maya, 'diary', 'Diary', 'entryline', 'note', 'private')
      // And somebody with no apps at all, whose list is the same list.
      let nobody = await k.account()

      let named = async (agent: ReturnType<typeof connector>) =>
        ((await agent.call('tools/list')).tools as { name: string }[])
          .map((t) => t.name)
      let his = await named(club.agent)
      // An app owner, a member of another space, a person with nothing, and
      // nobody at all: one list, in one order.
      assertEquals(await named(connector(k, maya.cookie)), his)
      assertEquals(await named(connector(k, nobody.cookie)), his)
      assertEquals(
        await named(connector(k, undefined, undefined, '/mcp?auth=mixed')),
        his,
      )
      assert(his.includes('app_deploy'), 'the platform tools are listed')
      assert(his.includes('graph_apply'), 'so is the write, signed out and in')
      assert(his.includes('store_mail_send'), 'and the mailbox')
      assertEquals(his.filter((n) => n.includes('__')), [], 'no per-app name')
      assertEquals(
        his.some((n) => n.includes('log_run') || n.includes('note')),
        false,
        "no app's own verb is a tool",
      )

      // What differs is the commands, which are a caller's own: his app's, and
      // nothing of hers — her app is in her space, and he is nobody there.
      let commands = (agent: ReturnType<typeof connector>) => commandsOf(agent)
      // Each app's own, and the two every word it declares is worth beside
      // them (@yaks/connector/app-commands).
      assertEquals((await commands(club.agent)).map((c) => c.name), [
        'log_run',
        'add_jog',
        'find_jog',
      ])
      assertEquals(
        (await commands(connector(k, maya.cookie))).map((c) => c.name),
        ['note', 'add_entryline', 'find_entryline'],
      )
      // And a person with no apps is told so in a sentence rather than nothing.
      assertStringIncludes(
        await connector(k, nobody.cookie).tool('commands'),
        'no app you can reach declares a command yet',
      )

      // The door says it will announce a moved list, and the instructions name
      // the apps in reach with their commands and how to run one.
      let init = await club.agent.call('initialize', HELLO)
      assertEquals(init.capabilities.tools.listChanged, true)
      assertStringIncludes(init.instructions, `${club.space}/runs`)
      assertStringIncludes(init.instructions, 'Commands: log_run')
      assertStringIncludes(init.instructions, 'command')

      // The session's stream: held open, and quiet through a deploy that grew a
      // command. The tool list did not move, so nothing is said about it — the
      // one thing that moves it now is a release (@yaks/mcp/stream `crossed`).
      let stream = await k.at('yaks.app', '/mcp', {
        headers: { cookie: jeff.cookie, accept: 'text/event-stream' },
      })
      assertEquals(stream.headers.get('content-type'), 'text/event-stream')
      ear = hearing(stream)
      await until(() => ear!.said().includes(': open'), {
        timeout: 10_000,
        poll: 50,
        label: 'the stream to open',
      })
      await club.agent.tool('app_files', {
        space: club.space,
        app: 'runs',
        op: 'write',
        path: 'vocab.json',
        content: vocabFile({ jog: { text: txt } }, {
          log_run: {
            description: 'Write a jog',
            input: { text: txt },
            required: ['text'],
            apply: { jog: { text: '$text' } },
          },
          jogs: { description: 'Every jog', query: '.jog' },
        }),
      })
      let grew = await club.agent.tool('app_deploy', {
        space: club.space,
        app: 'runs',
      })
      assertStringIncludes(grew, 'commands: log_run, jogs, add_jog, find_jog')
      // The new command answers straight away, with no list to re-read first.
      assertEquals(
        (await commands(club.agent)).map((c) => c.name),
        ['log_run', 'jogs', 'add_jog', 'find_jog'],
      )
      assertEquals(await named(club.agent), his, 'the roster did not move')
      assertEquals(ear.said().includes('list_changed'), false)
    } finally {
      await ear?.stop()
      await k.stop()
    }
  },
)

// And the schema door (T-34156). Jeff: "can we otherwise add some vocab tools?
// for getting specific parts and also the full thing probably? should come
// with docs, i expect, to explain the meaning". Three sizes over the caller's
// own words: the index, one component whole, and a kind.
test('graph_schema answers the index, a word whole, and a kind', async () => {
  let k = await kernel()
  try {
    let jeff = await k.account()
    let agent = connector(k, jeff.cookie)
    await agent.tool('app_new', {
      blank: true,
      slug: 'cookbook',
      title: 'Cookbook',
    })
    await agent.tool('app_files', {
      app: 'cookbook',
      op: 'write',
      path: 'vocab.json',
      content: vocabFile({ recipe: { serves: num } }),
    })
    await agent.tool('app_deploy', { app: 'cookbook' })
    type Entry = {
      description?: string
      before?: string[]
      properties: Record<string, { type: unknown; description?: string }>
      examples?: Record<string, unknown>[]
    }
    // Both halves of one answer: the markdown a person reads, and the
    // vocabulary document a program parses — held, as a client holds it, to
    // the output schema the tool is listed with.
    let { tools } = await agent.call('tools/list', {})
    let fits = new Ajv({ strict: false }).compile(
      tools.find((t: { name: string }) => t.name == 'graph_schema')
        .outputSchema,
    )
    let said = async (args: Record<string, unknown>, query = '.') => {
      let reply = await agent.call('tools/call', {
        name: 'graph_schema',
        arguments: args,
      })
      assert(fits(reply.structuredContent), JSON.stringify(fits.errors))
      let data = reply.structuredContent
      if (data.id) {
        let narrowed = await agent.call('tools/call', {
          name: 'result_query',
          arguments: {
            id: data.id,
            query:
              '(.structuredContent + {said: (.content | map(.text) | join("\\n"))}) | (' +
              query + ')',
          },
        })
        assert(!narrowed.isError, narrowed.content[0].text)
        assert(narrowed.structuredContent.values, 'the requested part fits')
        data = narrowed.structuredContent.values[0]
      }
      return {
        text: String(data.said ?? reply.content[0].text),
        defs: data.$defs as Record<string, Entry>,
        kinds: (data.kinds ?? {}) as Record<string, KindDecl>,
      }
    }

    // The index: every word the caller can reach, what it is, each property's
    // type — the app's own word among the platform's.
    let index = await said(
      {},
      `{
      "$defs": {recipe: .["$defs"].recipe, mail: .["$defs"].mail, doc: .["$defs"].doc},
      kinds: {recipe: .kinds.recipe},
      said: ("## recipe" + (.said | split("## recipe")[1] | split("## ")[0]))
    }`,
    )
    assert(index.defs.recipe, 'the app own word is in the index')
    assert(index.defs.mail)
    assertEquals(index.defs.doc.properties, {
      title: { type: 'string' },
      body: { type: 'string' },
    })
    assert(index.kinds.recipe, 'the app own word is a kind')
    assertStringIncludes(index.text, '## recipe (kind)\n\nserves')

    // One word whole: its entry as its vocab.json declares it, with an example
    // value; the markdown adds what points at it and the page that covers it.
    let mail = await said({ component: 'mail' })
    assertEquals(Object.keys(mail.defs), ['mail'])
    assertStringIncludes(mail.defs.mail.description!, 'envelope')
    assertEquals(mail.defs.mail.properties.verified.type, 'boolean')
    assertStringIncludes(
      mail.defs.mail.properties.verified.description!,
      'DKIM',
    )
    assertEquals(mail.kinds.mail.with, { doc: true })
    assert('from' in mail.defs.mail.examples![0])
    assertStringIncludes(
      mail.text,
      'Documentation: https://yaks.app/docs/mail.md',
    )
    // What points at a letter, from anywhere in reach: its own `reply_to`,
    // which is how a thread hangs together.
    assertStringIncludes(mail.text, '- mail.reply_to')

    // A kind is what an entity of it is made of: the word itself, then the
    // index entry of each word a whole one carries.
    let letter = await said({ kind: 'mail' })
    assertEquals(Object.keys(letter.defs), ['mail', 'doc'])

    let sms = await said({ component: 'sms' })
    assertStringIncludes(sms.defs.text.description!, 'text message')
    let messages = await said({ component: ['sms', 'message'] })
    assert(messages.defs.text.properties.message_id)
    assertStringIncludes(
      messages.defs.chat_message.description!,
      'chat platform',
    )

    // And a word nobody declared is a refusal that says where to look.
    let missing = (await assertRejects(
      () => agent.tool('graph_schema', { component: 'recipy' }),
      Error,
    )).message
    assertStringIncludes(missing, "no component 'recipy'")
    assertStringIncludes(missing, 'index')
  } finally {
    await k.stop()
  }
})

test('graph_schema resolves a space before choosing its vocabulary', async () => {
  let k = await kernel()
  try {
    let one = unique('schema-one'), two = unique('schema-two')
    let them = await seed(
      k,
      [one, two].map((slug) => ({ slug, apps: ['notes'] })),
    )
    let agent = connector(k, them.cookie)
    for (let [space, property] of [[one, 'title'], [two, 'date']]) {
      let target = { space, app: 'notes' }
      await agent.tool('app_files', {
        ...target,
        op: 'write',
        path: 'vocab.json',
        content: vocabFile({ schema_record: { [property]: txt } }),
      })
      await agent.tool('app_deploy', target)
    }
    let renamed = unique('schema-renamed')
    await agent.tool('space_set', { space: two, slug: renamed })
    let schema = async (space: string) => {
      let reply = await agent.call('tools/call', {
        name: 'graph_schema',
        arguments: { space, component: 'schema_record' },
      })
      assert(!reply.isError, reply.content[0].text)
      return reply.structuredContent.$defs.schema_record.properties
    }
    assertEquals(Object.keys(await schema(one)), ['title'])
    for (let space of [two, renamed, them.eids[two]]) {
      assertEquals(Object.keys(await schema(space)), ['date'])
    }
    let stranger = connector(k, (await k.account()).cookie)
    await assertRejects(
      () =>
        stranger.tool('graph_schema', {
          space: two,
          component: 'schema_record',
        }),
      Error,
      'not a member',
    )
  } finally {
    await k.stop()
  }
})

// A word asked for whole is its declaration as written, in keywords the
// authoring meta-schema never names: over every word in reach, the platform's
// and an app's own, the probe's client holds the answer to its listing, and the
// Worker's own check reports nothing as it leaves.
let unfit = (k: Awaited<ReturnType<typeof kernel>>) =>
  k.reported.filter((row) => JSON.stringify(row).includes('does not fit'))
test('graph_schema answers every word whole within its output schema', async () => {
  let k = await kernel()
  try {
    let jeff = await k.account()
    let agent = connector(k, jeff.cookie)
    await agent.tool('app_new', {
      blank: true,
      slug: 'cookbook',
      title: 'Cookbook',
    })
    await agent.tool('app_files', {
      app: 'cookbook',
      op: 'write',
      path: 'vocab.json',
      content: vocabFile({ recipe: { serves: { ...num, minimum: 1 } } }),
    })
    await agent.tool('app_deploy', { app: 'cookbook' })
    let namesOf = async (args: Record<string, unknown>) => {
      let reply = await agent.call('tools/call', {
        name: 'graph_schema',
        arguments: args,
      })
      let data = reply.structuredContent
      if (!data.id) return Object.keys(data.$defs).sort()
      let narrowed = await agent.call('tools/call', {
        name: 'result_query',
        arguments: { id: data.id, query: '.structuredContent["$defs"] | keys' },
      })
      assert(!narrowed.isError, narrowed.content[0].text)
      return narrowed.structuredContent.values[0] as string[]
    }
    let names = await namesOf({})
    assert(names.includes('recipe'))
    assertEquals(await namesOf({ component: names }), names)
    assertEquals(unfit(k), [])
  } finally {
    await k.stop()
  }
})

// The write door's schema is the generic bundle, whatever the caller's
// vocabulary, and graph_schema is where the words are read. A client checking a
// call against the listed schema passes the letter the guide teaches
// (public/docs/mail.md §Sending a letter), and the server is what refuses a
// word nobody declared, saying where the declared ones are read.
test('graph_apply takes the bundle a client sends, and the server decides', async () => {
  let k = await kernel()
  try {
    let jeff = await k.account()
    let agent = connector(k, jeff.cookie)
    await agent.tool('app_new', {
      blank: true,
      slug: 'cookbook',
      title: 'cookbook',
    })
    let { tools } = await agent.call('tools/list')
    let input = (tools as { name: string; inputSchema: object }[])
      .find((t) => t.name == 'graph_apply')!.inputSchema
    let ajv = new Ajv({ strict: false })
    let takes = (bundles: unknown) => ajv.compile(input)({ bundles })
    // The guide's own letter: a recipient wearing `email{address}`, the letter
    // as `doc` + `mail`, and the ask, `deliver{to}`.
    let sending = [
      { entity: { eid: '$ana' }, email: { address: 'ana@example.com' } },
      {
        entity: { eid: '$note' },
        doc: { title: 'Your order is on its way', body: 'Two jars.' },
        mail: {},
        deliver: { to: '$ana' },
      },
    ]
    assert(takes(sending), JSON.stringify(ajv.errors))
    let misspelt = [{
      entity: { eid: '$ana' },
      $app: 'cookbook',
      email: { adress: 'ana@example.com' },
    }]
    assert(takes(misspelt), JSON.stringify(ajv.errors))
    let refused = (await assertRejects(
      () => agent.tool('graph_apply', { bundles: misspelt }),
      Error,
    )).message
    assertStringIncludes(refused, 'unknown property: email.adress')
    assertStringIncludes(refused, 'email has address (string)')
    assertStringIncludes(refused, 'graph_schema')
  } finally {
    await k.stop()
  }
})
