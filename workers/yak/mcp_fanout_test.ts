// Discovery is release metadata, never a reason to fetch an app Store.
import { equal, ok, test } from '@yaks/testing'
import {
  commandsOf,
  connector,
  fresh,
  owned,
  signIn,
  txt,
  unique,
  vocabFile,
} from './probe.ts'
import { type Comp, mint } from '@yaks/graph'
import { toolEid } from '@yaks/tools'
import { operatorContext, operatorRoster } from './operator.ts'
import { operatorMemory } from './operator-testing.ts'
import { PLATFORM_OBJECT } from '@yaks/platform/door'
import { type Namespace } from '@yaks/durable-object/door'

let watched = async () => {
  let directory: string[] = []
  let fetched: { store: string; path: string }[] = []
  let k = await fresh({}, (env) => {
    let real = env.STORE
    env.STORE = {
      idFromName: (name) => name,
      get: (name) => ({
        fetch: (req) => {
          let path = new URL(req.url).pathname
          if (String(name) == PLATFORM_OBJECT) directory.push(path)
          else fetched.push({ store: String(name), path })
          return real.get(real.idFromName(String(name))).fetch(req)
        },
      }),
    } satisfies Namespace
  })
  return { k, fetched, directory }
}

test('MCP discovery fetches zero app Stores and a named write fetches only its app', async () => {
  let { k, fetched } = await watched()
  try {
    let person = await signIn(k)
    let agent = connector(k, person.cookie)
    let space = ''
    for (let app of ['recipes', 'chores', 'garden']) {
      let made = await agent.tool('app_new', {
        blank: true,
        slug: app,
        title: app,
      })
      space ||= /https:\/\/([a-z0-9-]+)\.yaks\.app/.exec(made)![1]
      await agent.tool('app_files', {
        space,
        app,
        files: [{
          path: 'vocab.json',
          content: vocabFile({ [app]: { name: txt } }),
        }],
      })
      await agent.tool('app_deploy', { space, app })
    }
    // A deploy's commit is minted after it answers; what is counted below is
    // discovery alone.
    await k.settled()
    for (let method of ['tools/list', 'initialize', 'tools/list']) {
      fetched.length = 0
      await agent.call(
        method,
        method == 'initialize'
          ? {
            protocolVersion: '2025-03-26',
            capabilities: {},
            clientInfo: { name: 'fanout', version: '1' },
          }
          : {},
      )
      equal(fetched, [], `${method} must not fetch app Stores`)
    }
    fetched.length = 0
    let commands = await commandsOf(agent)
    ok(commands.some((c) => c.name == 'add_recipes'))
    equal(fetched, [], 'commands must not fetch app Stores')
    // Redeployment must replace discovery, not an isolate cache, and an
    // undeployed draft must leave discovery unchanged.
    await agent.tool('app_files', {
      space,
      app: 'recipes',
      files: [
        {
          path: 'vocab.json',
          content: vocabFile({ recipes: { name: txt, ingredient: txt } }),
        },
      ],
    })
    let before = await commandsOf(agent, { space, app: 'recipes' })
    ok(!JSON.stringify(before).includes('ingredient'))
    await agent.tool('app_deploy', { space, app: 'recipes' })
    await k.settled()
    fetched.length = 0
    let after = await commandsOf(agent, { space, app: 'recipes' })
    ok(JSON.stringify(after).includes('ingredient'))
    equal(fetched, [])
    fetched.length = 0
    await agent.tool('graph_apply', {
      space,
      app: 'recipes',
      bundles: [{
        entity: { eid: crypto.randomUUID() },
        recipes: { name: 'Soup' },
      }],
    })
    ok(fetched.length > 0)
    ok(
      fetched.every(({ store }) => store.startsWith(`${space}/recipes.`)),
      JSON.stringify(fetched),
    )
  } finally {
    await k.stop()
  }
})

test('a scoped Operator read and its authorship check only ask the selected Store', async () => {
  let { k, fetched } = await watched()
  try {
    let person = await signIn(k)
    let agent = connector(k, person.cookie)
    let space = person.name
    for (let app of ['recipes', 'chores']) {
      await agent.tool('app_new', {
        space,
        slug: app,
        title: app,
        blank: true,
      })
      await agent.tool('app_deploy', { space, app })
    }
    let eid = crypto.randomUUID()
    await agent.tool('graph_apply', {
      space,
      app: 'recipes',
      bundles: [{
        entity: { eid },
        alias: { name: 'recipe:soup' },
        doc: { title: 'Soup' },
      }],
    })
    await k.settled()
    let scope = (await k.dir.space(space))!
    let ctx = await operatorContext(
      k.env,
      { person: person.person },
      scope,
      () => k.dir,
    )
    let tools = await operatorRoster(ctx, operatorMemory(), {
      space: scope.eid,
    })
    for (let id of [eid, 'recipe:soup']) {
      fetched.length = 0
      let answer = await tools.find((t) => t.name == 'graph_query')!.run({
        q: `id=${id} .fields=doc`,
        space,
        app: 'recipes',
      }, {
        session: mint(),
        call: { entity: { eid: mint() }, call: { to: toolEid('graph_query') } },
        entries: () => Promise.resolve([]),
      })
      ok(typeof answer === 'object' && answer.text.includes(eid))
      ok(fetched.some(({ store }) => store.startsWith(`${space}/recipes.`)))
      ok(
        fetched.every(({ store }) => store.startsWith(`${space}/recipes.`)),
        JSON.stringify(fetched),
      )
    }
  } finally {
    await k.stop()
  }
})

test('a scoped graph_show of a full eid uses one Store query and no directory filters', async () => {
  let { k, fetched, directory } = await watched()
  try {
    let person = await signIn(k)
    let agent = connector(k, person.cookie)
    let space = person.name, app = 'lookup'
    await agent.tool('app_new', {
      space,
      slug: app,
      title: app,
      blank: true,
    })
    await agent.tool('app_deploy', { space, app })
    let eid = mint(), former = mint()
    await agent.tool('graph_apply', {
      space,
      app,
      bundles: [{
        entity: { eid },
        alias: { name: former },
        doc: { title: 'Stored row' },
      }],
    })
    await k.settled()
    for (let id of [eid, former]) {
      fetched.length = directory.length = 0
      let { rows } = await agent.answer('graph_show', {
        id: `${id},.in=${space}/${app}`,
      })
      equal(rows.filter((b) => b.doc).map((b) => b.entity.eid), [eid])
      let queries = fetched.filter((r) => r.path == '/query')
      equal(queries.length, 1, JSON.stringify(queries))
      ok(queries[0].store.startsWith(`${space}/${app}.`))
      equal(directory.filter((path) => path == '/eids'), [])
    }
  } finally {
    await k.stop()
  }
})

test('a named text edit does not read the same entity from another space', async () => {
  let { k, fetched } = await watched()
  try {
    let person = await signIn(k)
    let agent = connector(k, person.cookie)
    let space = person.name, other = unique('foreign'), app = 'notes'
    await owned(k, person.person, other)
    let eid = mint(), former = mint()
    for (let slug of [space, other]) {
      await agent.tool('app_new', {
        space: slug,
        slug: app,
        title: app,
        blank: true,
      })
      await agent.tool('app_deploy', { space: slug, app })
      await agent.tool('graph_apply', {
        space: slug,
        app,
        bundles: [{
          entity: { eid },
          alias: { name: former },
          doc: { title: 'Note', body: slug },
        }],
      })
    }
    await k.settled()
    for (let slug of [space, other]) {
      fetched.length = 0
      let { rows } = await agent.answer('graph_apply', {
        app: `${slug}/${app}`,
        edits: [{
          id: former,
          text: [{ path: 'doc.body', append: ' updated' }],
        }],
      })
      equal(rows.filter((b) => b.doc).map((b) => (b.doc as Comp).body), [
        `${slug} updated`,
      ])
      equal(rows.filter((b) => b.doc).map((b) => b.entity.eid), [eid])
      let queries = fetched.filter((r) => r.path == '/query')
      ok(queries.length > 0)
      ok(
        queries.every((r) => r.store.startsWith(`${slug}/${app}.`)),
        JSON.stringify(queries),
      )
    }
  } finally {
    await k.stop()
  }
})
