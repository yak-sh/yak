// What a write through the connector answers and refuses, through the whole
// kernel (probe.ts `kernel`): deleted rows, preconditions, and the platform
// admin's writes.
import { test } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import {
  connector,
  kernel,
  meta,
  num,
  owned,
  txt,
  unique,
  vocabFile,
} from './probe.ts'
import { minted } from './mcp-probe.ts'
import { type Bundle, type Comp, token } from '@yaks/graph'
import { toolEid } from '@yaks/tools'

let k = await kernel()

// The connector's write answers every row it changed, those the write itself
// deleted among them, as @yaks/graph `apply` does.
let tidy = connector(k, (await k.account()).cookie)
await tidy.tool('app_new', { blank: true, slug: 'tidy', title: 'Tidy' })
await tidy.tool('app_files', {
  app: 'tidy',
  files: [{
    path: 'vocab.json',
    content: JSON.stringify({
      $defs: {
        ...JSON.parse(vocabFile({
          remark: { on: { type: 'string', ref: 'entity', death: 'cascade' } },
          dwelling: { street: txt },
          lodger: {
            in: {
              type: 'string',
              ref: 'entity',
              death: 'detach',
              sustains: true,
            },
          },
        }, {
          drop_note: {
            description: 'Delete a note',
            input: { note: { type: 'string' } },
            required: ['note'],
            apply: { entity: { eid: '$note' }, tombstone: {} },
          },
        })).$defs,
        // Read by the app's owner alone.
        audit: {
          readers: 'owner',
          properties: {
            on: { type: 'string', ref: 'entity', death: 'cascade' },
          },
        },
      },
    }),
  }],
})
await tidy.tool('app_deploy', { app: 'tidy' })

test('graph_apply answers the rows a delete took with it', async () => {
  let wrote = await tidy.tool('graph_apply', {
    app: 'tidy',
    bundles: [
      { entity: { eid: '$said' }, doc: { title: 'Said' } },
      { entity: { eid: '$reply' }, remark: { on: '$said' } },
      { entity: { eid: '$home' }, dwelling: { street: 'Elm' } },
      { entity: { eid: '$guest' }, lodger: { in: '$home' } },
    ],
  })
  let [said, reply, home, guest] = ['$said', '$reply', '$home', '$guest']
    .map((alias) => minted(wrote, alias))
  let deleted = async (eid: string) =>
    (JSON.parse(
      await tidy.tool('graph_apply', {
        app: 'tidy',
        bundles: [{ entity: { eid }, $delete: true }],
      }),
    ) as Bundle[]).filter((b) => b.tombstone).map((b) => b.entity.eid)
  assertEquals(await deleted(said), [said, reply])
  // The last lodger gone, the dwelling it sustained goes with it.
  assertEquals(await deleted(guest), [guest, home])
})

// An editor deletes a row the owner's private one hangs on: both go, and the
// answer counts the one the editor may not read instead of naming it.
let hung = async () => {
  let wrote = await tidy.tool('graph_apply', {
    app: 'tidy',
    bundles: [
      { entity: { eid: '$note' }, doc: { title: 'Shared' } },
      { entity: { eid: '$audit' }, audit: { on: '$note' } },
    ],
  })
  let guest = await k.account()
  let [made] = await meta(k).query('.app.slug=tidy')
  await meta(k).apply([{
    entity: { eid: crypto.randomUUID() },
    grant: { app: made.entity.eid, person: guest.person, access: 'editor' },
  }])
  let editor = connector(k, guest.cookie)
  // Every block of the reply: the count is words beside the data.
  let said = async (name: string, args: unknown) => {
    let { content } = await editor.call('tools/call', {
      name,
      arguments: args,
    })
    return content.map((c: { text?: string }) => c.text).join('\n')
  }
  let [space] = await meta(k).query(
    `.entity.eid=${(made.app as Comp).space}&.space`,
  )
  // The app's own page, as the editor's browser reaches it.
  let page = (path: string, body?: unknown) =>
    k.at(`${(space.space as Comp).slug}.yaks.app`, `/tidy/api/${path}`, {
      ...body ? { method: 'POST', body: JSON.stringify(body) } : {},
      headers: { cookie: guest.cookie, 'content-type': 'application/json' },
    })
  return {
    page,
    note: minted(wrote, '$note'),
    audit: minted(wrote, '$audit'),
    said,
  }
}

test('graph_apply counts the deleted rows its caller may not read', async () => {
  let { note, audit, said } = await hung()
  let told = await said('graph_apply', {
    app: 'tidy',
    bundles: [{ entity: { eid: note }, $delete: true }],
  })
  assertStringIncludes(told, '1 more deleted row is not listed')
  assertStringIncludes(told, note)
  assert(!told.includes(audit), told)
})

test("an app page's command counts the deleted rows its caller may not read", async () => {
  let { note, audit, page } = await hung()
  let told = await (await page('command', {
    name: 'drop_note',
    args: { note },
  })).text()
  assertStringIncludes(told, '1 more deleted row is not listed')
  assertStringIncludes(told, note)
  assert(!told.includes(audit), told)
})

test('a recorded command counts the deleted rows its caller may not read', async () => {
  let { note, audit, page } = await hung()
  let id = crypto.randomUUID()
  let call = { to: toolEid('drop_note'), args: { note }, source: id }
  await page('apply', [{ entity: { eid: id }, call }])
  await k.settled()
  let told = await (await page(`query?q=.result.call=${id}%26%3Fcontent`))
    .text()
  assertStringIncludes(told, '1 more deleted row is not listed')
  assertStringIncludes(told, note)
  assert(!told.includes(audit), told)
})

// Compare-and-set, through the connector (T-37614). A batch is atomic, which
// says nothing about the read that came before it: two callers who both read
// 40 gold both write 50, and the second is wrong about the world rather than
// about the write. `$was` is the graph's `--ff-only` — the SHA-256 of the
// value as it was read, per property — and the batch is refused whole when that
// property has moved since.
test(
  'a $was precondition refuses a batch built on a value that moved',
  async () => {
    let jeff = await k.account()
    let agent = connector(k, jeff.cookie)
    await agent.tool('app_new', {
      blank: true,
      slug: 'idler',
      title: 'Idler',
    })
    await agent.tool('app_files', {
      app: 'idler',
      files: [{
        path: 'vocab.json',
        content: vocabFile({ player: { gold: num, claimed: txt } }),
      }],
    })
    await agent.tool('app_deploy', { app: 'idler' })
    let hero = minted(
      await agent.tool('graph_apply', {
        app: 'idler',
        entities: [{
          entity: { eid: '$p' },
          player: { gold: 40, claimed: 'day 1' },
        }],
      }),
      '$p',
    )
    // What both claimants read, hashed the way the graph hashes it.
    let read = token('day 1')
    let claim = (gold: number, day: string) =>
      agent.tool('graph_apply', {
        app: 'idler',
        entities: [{
          entity: { eid: hero },
          player: { gold, claimed: day },
          $was: { player: { claimed: read } },
        }],
      })
    await claim(50, 'day 2')
    // The second reward, built on the same read, is refused by name — and the
    // sentence says which property moved, so the caller re-reads and merges.
    let conflict = await assertRejects(
      () => claim(60, 'day 2'),
      Error,
      'player.claimed',
    )
    assertStringIncludes(conflict.message, 'current: "day 2"')
    let retry = conflict.message.match(
      /Re-read with graph_query\(q: ("[^\n]+")\), then/,
    )
    assert(retry)
    let [row] = JSON.parse(
      await agent.tool('graph_query', { q: JSON.parse(retry[1]) }),
    ) as { player: { gold: number; claimed: string } }[]
    assertEquals(row.player, { gold: 50, claimed: 'day 2' })
  },
)

// Numbers are @yaks/id's, and an app's store does not load it (T-37831): an
// entity there is called by the eid its client minted, the answer carries no
// number to read, and asking the store to mint one is refused by name rather
// than answered with a bundle that has none.
test('an app store answers eids and no numbers, and refuses $num', async () => {
  let jeff = await k.account()
  let agent = connector(k, jeff.cookie)
  await agent.tool('app_new', {
    blank: true,
    slug: 'recipes',
    title: 'Recipes',
  })
  await agent.tool('app_files', {
    app: 'recipes',
    files: [{
      path: 'vocab.json',
      content: vocabFile({ recipe: { serves: num } }),
    }],
  })
  await agent.tool('app_deploy', { app: 'recipes' })
  let wrote = JSON.parse(
    await agent.tool('graph_apply', {
      app: 'recipes',
      entities: [{
        entity: { eid: '$cake' },
        doc: { title: 'Lemon cake' },
        recipe: { serves: 4 },
      }],
    }),
  ) as { entity: { eid: string; num?: number } }[]
  assert(wrote.every((b) => b.entity.num == null), JSON.stringify(wrote))

  // And the read says the same: `id=` answers the whole bundle, stamps and
  // all, and the spine on it carries the eid and the archetype it was filed
  // under — no number to read.
  let [whole] = JSON.parse(
    await agent.tool('graph_query', {
      app: 'recipes',
      filter: `id=${wrote[0].entity.eid}`,
    }),
  ) as { entity: Record<string, unknown> }[]
  assert(!('num' in whole.entity), JSON.stringify(whole.entity))

  // A request nothing answers is a refusal naming it, never a silent write.
  await assertRejects(
    () =>
      agent.tool('graph_apply', {
        app: 'recipes',
        entities: [{
          entity: { eid: '$tart' },
          recipe: { serves: 2 },
          $num: true,
        }],
      }),
    Error,
    '$num',
  )
})

// The platform's admin, an owner of `yak`, reads and fixes any app's rows by
// naming its space and app, as its owner would: through the store's own
// apply, recorded as the admin (T-63550), and puts back the version that
// should be live. Anybody else gets nothing new.
test('the platform admin reads, patches and rolls back an app it holds no seat in', async () => {
  let them = await k.account()
  let theirs = connector(k, them.cookie)
  let space = unique('own')
  let at = { space, app: 'sounds' }
  await owned(k, them.person, space)
  await theirs.tool('app_new', {
    blank: true,
    space,
    slug: 'sounds',
    title: 'sounds',
  })
  await theirs.tool('app_files', {
    ...at,
    files: [{
      path: 'vocab.json',
      content: vocabFile({ sfx: { notes: txt } }),
    }],
  })
  await theirs.tool('app_deploy', at)
  let bell = minted(
    await theirs.tool('graph_apply', {
      ...at,
      bundles: [{ entity: { eid: '$bell' }, sfx: { notes: 'doorbell' } }],
    }),
    '$bell',
  )
  type Row = { sfx: { notes: string }; updated?: { by: unknown } }
  let rows = async (agent: typeof theirs) =>
    JSON.parse(
      await agent.tool('graph_query', { ...at, q: '.sfx&?updated' }),
    ) as Row[]
  let patch = (agent: typeof theirs) =>
    agent.tool('graph_apply', {
      ...at,
      bundles: [{ entity: { eid: bell }, sfx: { notes: 'chime' } }],
    })

  let admin = connector(k, k.owner.cookie)
  assertEquals((await rows(admin)).map((r) => r.sfx.notes), ['doorbell'])
  await patch(admin)
  let [row] = await rows(theirs)
  assertEquals(row.sfx.notes, 'chime')
  assertStringIncludes(JSON.stringify(row.updated), k.owner.person)

  // And moves the app back to a version, as its owner would.
  await theirs.tool('app_files', { ...at, path: 'a.txt', content: 'a' })
  await theirs.tool('app_deploy', at)
  await admin.tool('app_rollback', { ...at, version: 1 })
  assertStringIncludes(await theirs.tool('app_versions', at), 'v1')

  let stranger = connector(k, (await k.account()).cookie)
  for (
    let [tool, args] of [
      ['app_files', { ...at, op: 'list' }],
      ['app_versions', at],
    ] as const
  ) {
    let error = await assertRejects(() => stranger.tool(tool, args), Error)
    assertStringIncludes(error.message, `not a member of ${space}`)
    assertStringIncludes(
      error.message,
      'ask an owner to invite you with member_add',
    )
    assertStringIncludes(error.message, 'as the platform admin')
    assertStringIncludes(
      error.message,
      `member_add(space: "${space}", email: "<your sign-in email>", role: "viewer")`,
    )
  }
  let malformed = await assertRejects(
    () =>
      theirs.tool('app_files', {
        ...at,
        op: 'list',
        space: `${space})|(.member.space.space.slug=${space}`,
      }),
    Error,
    'space: pass a space slug or eid',
  )
  assertStringIncludes(malformed.message, 'app_list()')
  await assertRejects(() => rows(stranger), Error, 'not a member')
  await assertRejects(() => patch(stranger), Error, 'not a member')
  await assertRejects(
    () => stranger.tool('app_rollback', { ...at, version: 2 }),
    Error,
    'not a member',
  )
})

// Support acts on a person's space through the platform role, never by
// joining it (T-6877): the admin releases, changes an app's settings and
// reads the space's connections at the doors its owner uses, with no seat.
test('the platform admin releases, sets and reads connections in a space it holds no seat in', async () => {
  let them = await k.account()
  let theirs = connector(k, them.cookie)
  let admin = connector(k, k.owner.cookie)
  let stranger = connector(k, (await k.account()).cookie)
  let space = unique('help')
  let at = { space, app: 'shop' }
  await owned(k, them.person, space)
  await theirs.tool('app_new', {
    blank: true,
    space,
    slug: 'shop',
    title: 'shop',
  })
  for (let agent of [stranger, admin]) {
    let acts = [
      () => agent.tool('app_files', { ...at, path: 'a.txt', content: 'a' }),
      () => agent.tool('app_files', { ...at, op: 'list' }),
      () => agent.tool('app_files', { ...at, op: 'read', path: 'a.txt' }),
      () => agent.tool('app_deploy', at),
      () => agent.tool('app_set', { ...at, slug: 'store' }),
      () => agent.answer('store_connection_list', { space }),
    ]
    if (agent == stranger) {
      for (let act of acts) await assertRejects(act, Error, 'not a member')
    } else for (let act of acts) await act()
  }
  assertStringIncludes(
    await theirs.tool('app_versions', { space, app: 'store' }),
    'v1',
  )
})
