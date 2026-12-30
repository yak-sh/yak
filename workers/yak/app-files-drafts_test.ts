// One app_files call makes several drafts of an app: the files they share
// sent once, each draft's own laid over them, all over what the call's own
// draft held.
import { equal, ok, test, throws } from '@yaks/testing'
import { commandRef } from '@yaks/tools/errors'
import './html-rewriter.ts'
import { suggested, txt, vocabFile } from './probe.ts'
import { seeded } from './testing.ts'
import { ADA, ADA_OWNS, SECRET } from '../../packages/identity/testing.ts'
import { preparedPlatform as platform } from './testing.ts'
import { call, type Ctx, TOOLS } from './tools.ts'
import { appStore } from './directory.ts'
import type { Listed } from '@yaks/directory/app-list-tool'
import { digest } from '@yaks/graph/sha256'
import { short } from '@yaks/id'
import { validateToolInput } from '@yaks/vocab/tools'
import { draftsOf, theirs } from '@yaks/release/written'
import { making } from './canvas-read.ts'
import { makingOf } from '@yaks/operator/app-canvas'
import { type AppDraft, toolDraft } from '@yaks/release/draft-choice'
import { parseHTML } from 'linkedom'

let runtime = platform(SECRET)
let { env } = runtime
let { dir, space } = await seeded(env, 'public', runtime.dir)
await dir.stamp({
  entities: [{ entity: { eid: ADA }, doc: { title: 'Ada' } }, {
    entity: { eid: space.eid },
    comp: { tier: 'plus', by: ADA, reason: 'Draft tool test fixture' },
  }],
}, ADA_OWNS)
let run = (
  name: string,
  args: Record<string, unknown>,
  call: string = crypto.randomUUID(),
  who?: Ctx['who'],
  directory = dir,
) => {
  let ctx: Ctx = { env, dir: directory, person: ADA, call, who }
  let tool = TOOLS.find((t) => t.name == name)!
  return tool.run(
    ctx,
    validateToolInput(
      tool,
      name == 'app_deploy'
        ? { message: 'Release the chosen draft changes.', ...args }
        : args,
    ),
  )
}
let made = async (slug: string) => {
  await run('app_new', { slug, title: slug, access: 'public', blank: true })
  return slug
}

test('files resolve a former slug and an exact title, and report a free slug to first deploys', async () => {
  let app = 'files-former'
  let title = 'Filing cabinet'
  let open = await run('app_new', { slug: app, title })
  await run('app_set', { app, slug: 'files-current' })
  for (let name of [app, title]) {
    let listed = await run('app_files', { space: space.slug, app: name })
    equal(listed.value?.draft, open.value?.draft)
  }
  let probe = await run('app_files', {
    space: space.slug,
    app,
    allow_missing: true,
  })
  equal(probe.value, { missing: true })
  equal(
    (await run('app_files', { app: title })).value?.draft,
    open.value?.draft,
  )
})

test('file lookups at a current slug admit with no space-wide app listing', async () => {
  let app = await made('files-at-address')
  let directory = {
    ...dir,
    page: (...args: Parameters<typeof dir.page>) => {
      equal(args[4], false)
      return dir.page(...args)
    },
    holding: (...args: Parameters<typeof dir.holding>) => {
      equal(args[3], false)
      return dir.holding(...args)
    },
    apps: () => {
      throw new Error('listing a known app must not read the space roster')
    },
  }
  for (let at of [{ space: space.slug, app }, { app }]) {
    let answer = await run('app_files', at, undefined, undefined, directory)
    equal(answer.value?.files, [])
  }
})

test('a released draft handle names the release and the current draft', async () => {
  let app = await made('files-released-draft')
  let path = 'index.html'
  let write = (content: string) => run('app_files', { app, path, content })
  let released = String((await write('<h1>Released</h1>')).value?.draft)
  await run('app_deploy', { app, draft: released })
  let current = String((await write('<h1>Current</h1>')).value?.draft)
  let read = (draft: string) => run('app_files', { app, path, draft })
  for (let handle of [released, short(released)]) {
    let error = await throws(() => read(handle), 'was released as v1') as Error
    ok(error.message.includes(current), error.message)
  }
  equal((await read(short(current))).value?.content, '<h1>Current</h1>')
  let deployed = await run('app_deploy', { app, draft: short(current) })
  equal(deployed.value?.version, 2)
})

test('app_new stages a UI kit module page and dependencies in one draft', async () => {
  let app = 'starter-kit'
  let title = 'Plans <&> work'
  let made = await run('app_new', { slug: app, title })
  ok(made.text.includes('The UI kit starter is staged'))
  let draft = made.value?.draft
  let eid = made.value?.eid
  if (typeof draft != 'string' || typeof eid != 'string') {
    throw new Error('app_new did not return an app and draft')
  }
  let read = async (path: string) => {
    let file = await run('app_files', { app, draft, op: 'read', path })
    return String(file.value?.content)
  }
  let { document } = parseHTML(await read('index.html'))
  equal(document.querySelector('title')?.textContent, title)
  equal(
    [...document.querySelectorAll('link[rel=stylesheet]')].map((l) =>
      l.getAttribute('href')
    ),
    ['./theme.css'],
  )
  // The style guide is the platform's, answered for every app (D-497).
  await throws(() => read('style-guide.html'))
  let module = document.querySelector('script[type="module"]')!
  let entry = module.getAttribute('src')!.replace(/^\.\//, '')
  let source = await read(entry)
  ok(source.includes("from '@yaks/ui'"))
  ok(source.includes("from '@yaks/ui/stock'"))
  let { dependencies } = JSON.parse(await read('package.json'))
  equal(dependencies['@yaks/ui'], 'platform')
  equal(dependencies['@yaks/ux'], 'platform')
  let pages = async () =>
    makingOf(await making(env, dir, { person: ADA, role: 'owner' }, eid), eid)
      ?.pages.map((p) => p.title)
  equal(await pages(), [])
  await run('app_files', { app, draft, path: entry, content: source + '\n' })
  equal(await pages(), [title])
})

test('blank: true stages nothing, and a kit sent by an older caller changes nothing', async () => {
  let made = await run('app_new', {
    slug: 'no-starter',
    title: 'No starter',
    blank: true,
  })
  ok(made.text.includes('package.json'), made.text)
  equal(made.value?.draft, undefined)
  equal(await open('no-starter'), [])
  equal(await held('no-starter'), {})
  let kit = await run('app_new', {
    slug: 'kit-false',
    title: 'Kit',
    kit: false,
  })
  equal(Object.keys(await held('kit-false')).sort(), [
    'index.html',
    'main.tsx',
    'package.json',
    'theme.css',
  ])
  ok(kit.value?.draft)
})

// Files as the tool takes them, and as a read answers them: path to sha.
let sent = (files: Record<string, string>) =>
  Object.entries(files).map(([path, content]) => ({ path, content }))
let shas = async (files: Record<string, string>) =>
  Object.fromEntries(
    await Promise.all(
      Object.entries(files).map(async ([path, content]) =>
        [path, await digest(content)] as const
      ),
    ),
  )
let held = async (app: string, draft?: string) => {
  let out = await run('app_files', { app, op: 'read', draft })
  let files = out.value!.files as { path: string; sha: string }[]
  return Object.fromEntries(files.map((f) => [f.path, f.sha]))
}
let open = async (slug: string) =>
  (await dir.drafts((await dir.app(space, slug))!)).map((d) => d.eid).sort()

let choices = async (
  call: () => Promise<unknown>,
  drafts: [string, string[]][],
) => {
  let { message } = await throws(
    call,
    `has ${drafts.length} open drafts`,
  ) as Error
  for (let [id, paths] of drafts) {
    let line = message.split('\n').find((l) => l.startsWith(`- ${id} · `))!
    ok(/ · (just now|[^·]+ ago|in [^·]+) · /.test(line), message)
    for (let path of paths) ok(line.includes(path), message)
  }
  return message
}

let recovery = (message: string, tool: string) =>
  suggested(
    message.split('\n').find((line) => line.startsWith(`${tool}(`))!,
    tool,
  )

let SHARED = { 'copy.json': '{"hero":"Welcome"}', 'seed.json': '[]' }
let OWN: Record<string, string>[] = [
  { 'index.html': '<h1 data-copy="hero">warm</h1>', 'warm.css': 'i{}' },
  { 'index.html': '<h1 data-copy="hero">plain</h1>', 'style.css': 'b{}' },
  { 'index.html': '<h1 data-copy="hero">bold</h1>' },
]
let fanned = (app: string, more: Record<string, unknown> = {}, call?: string) =>
  run('app_files', {
    app,
    files: sent(SHARED),
    drafts: OWN.map((own) => ({ files: sent(own) })),
    ...more,
  }, call)

test('a new app whose vocab went in first ends with one draft per entry, each holding it, the shared files and its own', async () => {
  let app = await made('fresh')
  let vocab = { 'vocab.json': '{"$defs":{}}' }
  await run('app_files', { app, files: sent(vocab) })
  let out = await fanned(app)
  let ids = out.value!.drafts as string[]
  equal(ids.length, 3)
  equal(await open(app), [...ids].sort())
  for (let [i, id] of ids.entries()) {
    equal(await held(app, id), await shas({ ...vocab, ...SHARED, ...OWN[i] }))
    ok(out.text.includes(`draft ${id}:\nindex.html`), out.text)
  }
  for (let step of ['app_preview', 'decision_new', 'app_deploy']) {
    ok(out.text.includes(step), out.text)
  }
})

test("an app with a live version keeps what live holds in every draft, and each draft's own over it", async () => {
  let app = await made('live')
  let live = { 'index.html': '<h1>live</h1>', 'about.html': '<p>about</p>' }
  await run('app_files', { app, files: sent(live) })
  await run('app_deploy', { app })
  let instrument = crypto.randomUUID()
  let who = { person: ADA, agent: 'Claude', via: 'oauth' as const, instrument }
  let ids = (await run(
    'app_files',
    {
      app,
      files: sent(SHARED),
      drafts: OWN.map((own) => ({ files: sent(own) })),
    },
    crypto.randomUUID(),
    who,
  )).value!.drafts as string[]
  equal(await open(app), [...ids].sort())
  for (let [i, id] of ids.entries()) {
    equal(await held(app, id), await shas({ ...live, ...SHARED, ...OWN[i] }))
  }
  let listing = (await run('app_files', { app, op: 'list' })).value!
  equal(listing.draft, null)
  equal(listing.version, 1)
  equal(
    (listing.drafts as { draft: string }[]).map((d) => d.draft).sort(),
    [...ids].sort(),
  )
  let { message } = await throws(
    () => run('app_deploy', { app, base: 1 }),
    `has ${ids.length} open drafts`,
  ) as Error
  for (let draft of ids) {
    let line = message.split('\n').find((l) => l.startsWith(`- ${draft} · `))!
    ok(line.includes(`author session ${instrument} · base v1`), message)
    ok(
      message.includes(
        commandRef('app_deploy', {
          space: space.slug,
          app,
          draft,
          base: 1,
          message: 'Release the chosen draft changes.',
        }).text,
      ),
      message,
    )
  }
  for (
    let args of [
      { op: 'read' },
      { path: 'a.txt', content: 'a' },
    ]
  ) {
    let refusal = await choices(
      () => run('app_files', { app, ...args }),
      ids.map((id, i) => [id, Object.keys(OWN[i])]),
    )
    ok(refusal.includes(`author session ${instrument} · base v1`), refusal)
    if (args.op == 'read') {
      let summary = refusal.split('\n')[0]
      ok(!summary.includes('read takes path'), summary)
      let retry = recovery(refusal, 'app_files')
      let selected = String(retry.draft)
      equal(
        await held(app, selected),
        await shas({
          ...live,
          ...SHARED,
          ...OWN[ids.indexOf(selected)],
        }),
      )
    }
  }
})

test("files select this session's only current draft among other sessions' drafts", async () => {
  let app = await made('session-draft')
  let who = (instrument: string) => ({
    person: ADA,
    agent: 'Claude',
    via: 'oauth' as const,
    instrument,
  })
  let alice = who(crypto.randomUUID())
  let bob = who(crypto.randomUUID())
  let write = (content: string, caller: Ctx['who'], draft?: string) =>
    run(
      'app_files',
      { app, path: 'index.html', content, draft },
      undefined,
      caller,
    )
  let a = (await write('original', alice, 'new')).value?.draft as string
  let b = (await write('other session', bob, 'new')).value?.draft as string
  let wrote = await write('updated', alice)
  equal(wrote.value?.draft, a)
  let read = (draft?: string) =>
    run(
      'app_files',
      { app, op: 'read', path: 'index.html', draft },
      undefined,
      alice,
    )
  let preview = (caller: Ctx['who'], draft?: string) =>
    run(
      'app_preview',
      { app, screenshot: false, draft },
      undefined,
      caller,
    )
  equal((await read()).value?.content, 'updated')
  equal((await read(b)).value?.content, 'other session')
  equal((await preview(alice)).value?.draft, a)
  equal((await preview(bob)).value?.draft, b)

  let c = (await write('second draft', alice, 'new')).value?.draft as string
  equal((await read(c)).value?.content, 'second draft')
  equal((await read(a)).value?.content, 'updated')
  for (
    let call of [
      () => write('unaddressed edit', alice),
      () => read(),
      () => preview(alice),
      () => preview(who(crypto.randomUUID())),
    ]
  ) {
    let refusal = await choices(
      call,
      [a, b, c].map((id) => [id, ['index.html']]),
    )
    let option = (id: string) =>
      refusal.split('\n').find((line) => line.startsWith(`- ${id}`))!
    ok(
      option(a).includes('by Ada') && option(a).includes(alice.instrument),
      refusal,
    )
    ok(option(b).includes(bob.instrument), refusal)
  }
})

test('an implicit file read picks the latest edit among the caller’s drafts', async () => {
  let draft = (eid: string, via: string, day: string): AppDraft => ({
    eid,
    via,
    by: null,
    at: `2026-12-${day}T01:00:00.000Z`,
    base: 1,
    previewed: null,
    branch: null,
  })
  let first = draft(crypto.randomUUID(), 'caller', '01')
  let second = draft(crypto.randomUUID(), 'caller', '02')
  let other = draft(crypto.randomUUID(), 'other', '04')
  let pick = toolDraft(
    (draft) => commandRef('app_files', { draft }),
    undefined,
    undefined,
    undefined,
    (d) => d.via == 'caller',
    { latestOwn: true, retry: commandRef('app_files') },
  )
  equal(
    await pick(
      {
        draftRelease: () => Promise.resolve(null),
        writers: () => Promise.resolve(new Map()),
        written: (_, id) =>
          Promise.resolve(
            id == first.eid
              ? [{
                eid: crypto.randomUUID(),
                path: 'index.html',
                sha: null,
                at: '2026-12-03T01:00:00.000Z',
              }]
              : [],
          ),
      },
      { slug: 'site', version: 1 },
      [first, second, other],
    ),
    first,
  )
})

test('draft-only apps are listed, and a trashed one names the drafts and how to recover them', async () => {
  let app = await made('draft-only')
  let args = { app: `${space.slug}/${app}`, op: 'list' }
  let ids = (await fanned(app)).value!.drafts as string[]
  // A slug one letter off is refused with the app it was likely meant for.
  let unknown = await throws(
    () =>
      run('app_files', { ...args, app: `${space.slug}/${app.slice(0, -1)}` }),
    new RegExp(`Active apps \\(closest first\\): [^.]*\\b${app}\\b`),
  ) as Error
  let retry = ok(
    /Retry with (\{[^\n]+?\})/.exec(unknown.message)?.[1],
    unknown.message,
  )
  await choices(
    () => run('app_files', { ...JSON.parse(retry), op: 'list' }),
    ids.map((id, i) => [id, Object.keys(OWN[i])]),
  )
  let listedSpace = unknown.message.match(/app_list\(space: '(.*?)'\)/)![1]
  let listing = () => run('app_list', { space: listedSpace })
  let spaces = (out: Awaited<ReturnType<typeof listing>>) =>
    out.value!.spaces as Listed[]
  let before = await listing()
  let listed = spaces(before)[0].apps.find((a) => a.slug == app)!
  equal(listed.version, 0)
  equal([...(listed.drafts ?? [])].sort(), [...ids].sort())
  for (let id of ids) ok(before.text.includes(id), before.text)

  await run('app_delete', args)
  let refused = await throws(
    () => run('app_files', args),
    'is in the trash',
  ) as Error
  for (let id of ids) ok(refused.message.includes(id), refused.message)
  let inTrash = await listing()
  let after = spaces(inTrash)[0]
  ok(!after.apps.some((a) => a.slug == app))
  let kept = after.trash.find((a) => a.slug == app)!
  equal([...(kept.drafts ?? [])].sort(), [...ids].sort())
  for (let id of ids) ok(inTrash.text.includes(id), inTrash.text)
  let restore = recovery(refused.message, 'app_restore')
  equal(restore.app, kept.eid)
  let restored = await run('app_restore', restore)
  ok(restored.text.includes('has no live version'), restored.text)
  let again = await choices(
    () => run('app_files', args),
    ids.map((id, i) => [id, Object.keys(OWN[i])]),
  )
  ok(again.includes('has no live version'), again)
  equal(await held(app, ids[0]), await shas({ ...SHARED, ...OWN[0] }))
})

// The call cut off where the last entry's bytes go out, so the drafts before
// it may have landed and it has not.
let cutOff = async (sha: string, work: () => Promise<unknown>) => {
  let put = env.BLOBS.put
  env.BLOBS.put = (key, ...rest) => {
    if (!key.endsWith(sha)) return put.call(env.BLOBS, key, ...rest)
    env.BLOBS.put = put
    throw new Error('cut off')
  }
  await throws(work, 'cut off').finally(() => env.BLOBS.put = put)
}

test('the call sent again after it was cut off, and again after it landed, lands in the same drafts', async () => {
  let app = await made('again')
  let vocab = { 'vocab.json': '{}' }
  await run('app_files', { app, files: sent(vocab) })
  let call = crypto.randomUUID()
  let last = (await shas(OWN[2]))['index.html']
  await cutOff(last, () => fanned(app, {}, call))
  let first = (await fanned(app, {}, call)).value!.drafts as string[]
  let again = (await fanned(app, {}, call)).value!.drafts as string[]
  equal(again, first)
  equal(await open(app), [...first].sort())
  for (let [i, id] of first.entries()) {
    equal(await held(app, id), await shas({ ...vocab, ...SHARED, ...OWN[i] }))
  }
})

test('drafts with draft new start every draft from the live files, beside the one the conversation holds', async () => {
  let app = await made('anew')
  let live = { 'index.html': '<h1>live</h1>' }
  await run('app_files', { app, files: sent(live) })
  await run('app_deploy', { app })
  let mine = (await run('app_files', { app, files: sent({ 'a.txt': 'a' }) }))
    .value!.draft as string
  let listing = await run('app_list', { space: space.slug, app })
  let listed = (listing.value!.spaces as Listed[])[0].apps[0]
  equal([listed.version, listed.drafts], [1, [mine]])
  ok(listing.text.includes(mine))
  let ids = (await fanned(app, { draft: 'new' })).value!.drafts as string[]
  equal(ids.length, 3)
  equal(await open(app), [mine, ...ids].sort())
  for (let [i, id] of ids.entries()) {
    equal(await held(app, id), await shas({ ...live, ...SHARED, ...OWN[i] }))
  }
  await run('app_delete', { app })
})

test('drafts needs a write and says how to send more than four choices', async () => {
  let app = 'refused'
  await throws(() => fanned(app, { op: 'patch' }), 'drafts: for a write')
  await throws(
    () =>
      run('app_files', {
        app,
        drafts: Array.from({ length: 5 }, () => ({ files: sent(OWN[0]) })),
      }),
    'Send the rest in later calls with draft: new',
  )
})

test('one drafts entry is a plain write with its files over the shared files', async () => {
  let app = await made('single')
  let out = await run('app_files', {
    app,
    files: sent({ ...SHARED, 'index.html': 'shared' }),
    drafts: [{ files: sent(OWN[0]) }],
  })
  equal(Object.keys(out.value!).sort(), ['already', 'draft', 'wrote'])
  let id = String(out.value!.draft)
  equal(await open(app), [id])
  equal(await held(app), await shas({ ...SHARED, ...OWN[0] }))
  let next = await run('app_files', {
    app,
    draft: 'new',
    drafts: [{ files: sent(OWN[1]) }],
  })
  equal(await held(app, String(next.value!.draft)), await shas(OWN[1]))
})

test('files and previews use a lone draft and offer recovery when a draft closes', async () => {
  let app = await made('closed')
  let write = (path: string, content: string, draft?: string) =>
    run('app_files', { app, path, content, ...draft ? { draft } : {} })
  let show = (draft?: string, released = false) =>
    run('app_preview', {
      app,
      screenshot: false,
      released,
      ...draft ? { draft } : {},
    })
  let opened = await run(
    'app_files',
    {
      app,
      files: sent(OWN[0]),
    },
    crypto.randomUUID(),
    {
      person: ADA,
      agent: 'Claude',
      via: 'oauth',
      instrument: crypto.randomUUID(),
    },
  )
  let first = String(opened.value!.draft)
  equal(await held(app), await shas(OWN[0]))
  equal((await show()).value!.draft, first)
  equal((await write('notes.txt', 'mine')).value!.draft, first)

  let next = String((await write('next.txt', 'next', 'new')).value!.draft)
  let other = String((await write('other.txt', 'other', 'new')).value!.draft)
  await choices(() => show(), [
    [first, ['warm.css']],
    [next, ['next.txt']],
    [other, ['other.txt']],
  ])
  for (let draft of [first, next]) await run('app_deploy', { app, draft })
  for (let call of [() => show(first), () => held(app, first)]) {
    let { message } = await throws(
      call,
      `was released as v1, which closed it. The live version is v2.`,
    ) as Error
    ok(message.includes(other) && message.includes('other.txt'), message)
  }
  equal((await show(first, true)).value!.version, 2)

  await run('app_files', { app, op: 'discard', draft: other })
  for (let call of [() => show(other), () => write('new.txt', 'new', other)]) {
    let { message } = await throws(
      call,
      'may have been released or discarded',
    ) as Error
    ok(
      message.includes('An app_files write without draft opens a new draft.'),
      message,
    )
  }
  let preview = await show()
  equal(preview.value, (await show(undefined, true)).value)
  ok(preview.text.includes('No current draft is open.'), preview.text)
  equal(
    await held(app),
    await shas({ ...OWN[0], 'notes.txt': 'mine', 'next.txt': 'next' }),
  )
  let fresh = (await write('new.txt', 'new')).value!.draft
  equal(await open(app), [fresh])
})

test('a release takes one option and leaves the others behind: open, but no draft an unnamed call or the page lands in', async () => {
  let app = await made('picked')
  let live = { 'index.html': '<h1>live</h1>' }
  await run('app_files', { app, files: sent(live) })
  await run('app_deploy', { app })
  let [picked, ...rest] = (await fanned(app)).value!.drafts as string[]
  await run('app_deploy', { app, draft: picked })
  let row = async () => (await dir.app(space, app))!
  let page = async () =>
    theirs(await draftsOf(dir, await row()), { person: ADA, role: 'owner' })
  equal(await open(app), [...rest].sort())
  equal(await page(), null)
  // An unnamed read is live, the option the release took.
  let released = await held(app)
  equal(released['index.html'], (await shas(OWN[0]))['index.html'])
  // Named, an option left behind is still read, laid over live.
  equal(await held(app, rest[1]), {
    ...released,
    ...await shas({ ...SHARED, ...OWN[2] }),
  })

  let wrote = (await run('app_files', { app, path: 'a.txt', content: 'a' }))
    .value!.draft as string
  ok(!rest.includes(wrote))
  equal(await held(app, wrote), {
    ...released,
    ...await shas({ 'a.txt': 'a' }),
  })
  equal((await page())?.eid, wrote)

  // Worked in since the release, an option is current again.
  await run('app_files', { app, path: 'b.txt', content: 'b', draft: rest[0] })
  equal(
    (await draftsOf(dir, await row())).filter((d) => d.behind).map((d) =>
      d.eid
    ),
    [rest[1]],
  )
})

test('a plain write answers as it did, in the one draft it opened', async () => {
  let app = await made('plain')
  let out = await run('app_files', { app, files: sent(SHARED) })
  equal(Object.keys(out.value!).sort(), ['already', 'draft', 'wrote'])
  equal(await open(app), [out.value!.draft])
  ok(out.text.includes(`In draft ${out.value!.draft}`), out.text)
  // A read of a file it lacks names the ones it holds, for the next read.
  let absent = await throws(
    () => run('app_files', { app, op: 'read', path: 'index.html' }),
    `no file index.html in draft ${out.value!.draft}. To create it`,
  ) as Error
  ok(absent.message.includes('It holds copy.json, seed.json.'))
  ok(absent.message.includes('No vocab.json or vocab.yml manifest here.'))
  equal(
    (await run('app_files', recovery(absent.message, 'app_files'))).value!
      .draft,
    out.value!.draft,
  )
  let missing = await throws(
    () => run('app_files', { app, op: 'read', path: 'NOTES.md' }),
    'To create it, call app_files(',
  )
  let create = suggested((missing as Error).message, 'app_files')
  equal([create.app, create.draft, create.op, create.path], [
    app,
    out.value!.draft,
    'write',
    'NOTES.md',
  ])
  let written = await run('app_files', { ...create, content: 'Notes' })
  equal(written.value!.draft, out.value!.draft)
  // A refused argument ends with the whole shape its op takes.
  await throws(
    () => run('app_files', { app, content: 'x' }),
    "path is required. Set path to a file path relative to the app root, such as 'index.html'. — write takes path and content",
  )
})

test('missing reads and patches point to the files in the tree they searched', async () => {
  let app = await made('missing-files')
  await run('app_files', {
    app,
    files: sent({ 'index.html': '<p>Hi</p>', 'vocab.json': '{}' }),
  })
  await run('app_deploy', { app })
  let written = await run('app_files', {
    app,
    files: sent({ 'draft.txt': 'x', 'vocab.yml': '{}' }),
  })
  let draft = String(written.value!.draft)
  for (
    let args of [
      { op: 'read', path: 'missing.html' },
      { op: 'patch', path: 'missing.html', find: 'x', replace: 'y' },
    ]
  ) {
    for (
      let [target, tree, paths, manifest] of [
        [
          draft,
          `draft ${draft}`,
          ['draft.txt', 'index.html', 'vocab.json', 'vocab.yml'],
          'vocab.yml',
        ],
        ['new', 'live v1', ['index.html', 'vocab.json'], 'vocab.json'],
      ] as const
    ) {
      let { message } = await throws(
        () => run('app_files', { app, draft: target, ...args }),
        `no file missing.html in ${tree}`,
      ) as Error
      ok(message.includes(`holds ${paths.join(', ')}.`), message)
      ok(message.includes(`The app manifest is ${manifest}.`), message)
      let listed = await run('app_files', recovery(message, 'app_files'))
      equal(
        (listed.value!.files as { path: string }[]).map((f) => f.path),
        [...paths],
      )
      equal(listed.value!.draft, target == 'new' ? null : target)
    }
  }
})

for (
  let [held, asked] of [
    ['vocab.json', 'vocab.yml'],
    ['vocab.yml', 'vocab.json'],
  ] as const
) {
  test(`a missing ${asked} beside ${held} points to ${held}, with no call to create it`, async () => {
    let app = await made(`one-${held.replace('.', '-')}`)
    await run('app_files', { app, files: sent({ [held]: '{}' }) })
    let { message } = await throws(
      () => run('app_files', { app, op: 'read', path: asked }),
      `no file ${asked} in draft`,
    ) as Error
    ok(!message.includes('To create it'), message)
    ok(!message.includes('op: "write"'), message)
    ok(message.includes(`${held} is the app’s vocabulary.`), message)
  })
}

test('a list tells the files a draft deleted from the ones it holds', async () => {
  let app = await made('draft-deletes')
  await run('app_files', {
    app,
    files: sent({ 'index.html': 'live', 'old.js': 'live' }),
  })
  await run('app_deploy', { app })
  let written = await run('app_files', {
    app,
    files: sent({ 'index.html': 'edited', 'race_test.js': 'test' }),
  })
  let draft = String(written.value!.draft)
  for (let path of ['race_test.js', 'old.js']) {
    await run('app_files', { app, draft, op: 'delete', path })
  }
  let listed = await run('app_files', { app, draft, op: 'list' })
  ok(
    listed.text.includes(
      `Draft ${draft} differs from live v1 in index.html, old.js (deleted);`,
    ),
    listed.text,
  )
  ok(
    listed.text.includes(
      'Written in this draft but now the same as live: race_test.js (deleted).',
    ),
    listed.text,
  )
  let [row] = listed.value!.drafts as { paths: string[]; deleted: string[] }[]
  equal(row.paths, ['index.html', 'old.js', 'race_test.js'])
  equal(row.deleted, ['old.js', 'race_test.js'])
  // Beside the live files, the same draft is one of the others.
  let live = await run('app_files', { app, draft: 'new', op: 'list' })
  ok(
    live.text.includes('index.html, old.js (deleted), race_test.js (deleted)'),
    live.text,
  )
  // Written again, the file is the draft's once more.
  await run('app_files', { app, draft, path: 'race_test.js', content: 'again' })
  let again = await run('app_files', { app, draft, op: 'list' })
  ok(
    again.text.includes('in index.html, old.js (deleted), race_test.js;'),
    again.text,
  )
})

test('a new draft points to an existing page or explains the first write', async () => {
  let app = await made('draft-entry')
  let args = { app, draft: 'new', op: 'read', path: 'index.html' }
  let { message } = await throws(
    () => run('app_files', args),
    'A write opens the new draft and saves its first file.',
  ) as Error
  let create = suggested(message, 'app_files')
  let written = await run('app_files', {
    ...create,
    path: 'studio.html',
    content: '<p>Studio</p>',
  })
  ok(written.value?.draft)
  await run('app_deploy', { app, draft: written.value?.draft })
  await throws(
    () => run('app_files', args),
    'Read studio.html for an existing page.',
  )
  equal(
    (await run('app_files', { ...args, path: 'studio.html' })).value?.content,
    '<p>Studio</p>',
  )
})

let crowded = await made('many-file-names')
let assets = Object.fromEntries(
  Array.from({ length: 46 }, (_, i) => [`assets/image-${i}.txt`, 'x']),
)
await run('app_files', {
  app: crowded,
  files: sent({
    ...assets,
    'index.html': '<p>Hi</p>',
    'wrangler.jsonc': '{}',
    'vocab.json': '{}',
  }),
})
await run('app_deploy', { app: crowded })

test('a missing file in a long live list gets the count and nearby whole paths', async () => {
  for (
    let args of [
      { op: 'read' },
      {
        op: 'patch',
        edits: [{ path: 'wrangler.json', find: 'x', replace: 'y' }],
      },
    ]
  ) {
    let { message } = await throws(
      () =>
        run('app_files', {
          app: crowded,
          draft: 'new',
          path: 'wrangler.json',
          ...args,
        }),
      'holds 49 files. Closest paths: wrangler.jsonc',
    ) as Error
    ok(message.includes('The app manifest is vocab.json.'), message)
    let recoveryArgs = recovery(message, 'app_files')
    equal([recoveryArgs.app, recoveryArgs.draft, recoveryArgs.op], [
      crowded,
      'new',
      'list',
    ])
    ok(message.length < 500)
  }
})

test('a missing style guide source points to the generated page in the same tree', async () => {
  let { message } = await throws(() =>
    run('app_files', {
      app: crowded,
      draft: 'new',
      op: 'read',
      path: 'style-guide.html',
    }), 'no file style-guide.html in live v1') as Error
  let preview = await run('app_preview', recovery(message, 'app_preview'))
  ok(preview.text.includes(`/${crowded}/style-guide/`), preview.text)
})

let version = async (app: string) => (await dir.app(space, app))!.version
let rowsOf = async (app: string, path: string, init?: RequestInit) => {
  let at = (await dir.app(space, app))!
  let answer = await appStore(env.STORE, space, at)(path, init, ADA_OWNS)
  return await answer.text()
}
let apply = (app: string, row: Record<string, unknown>) =>
  rowsOf(app, '/apply', {
    method: 'POST',
    body: JSON.stringify([{ entity: { eid: crypto.randomUUID() }, ...row }]),
  })

test('a delete says how to bring the file back, a second says it was done, and restore does it', async () => {
  let app = await made('delete-restore')
  await run('app_files', { app, files: sent({ 'old.js': 'kept' }) })
  await run('app_deploy', { app })
  let path = 'old.js'
  let gone = await run('app_files', { app, op: 'delete', path })
  ok(gone.text.startsWith('deleted old.js — app_files'), gone.text)
  ok(gone.text.includes("op: 'restore', path: 'old.js') brings it back"))
  let again = await run('app_files', { app, op: 'delete', path })
  ok(again.text.startsWith('already deleted old.js'), again.text)
  await run('app_files', { app, op: 'restore', path })
  let read = await run('app_files', { app, op: 'read', path })
  equal(read.value?.content, 'kept')
})

test('a deploy whose page loads a file it lacks is refused, and the live release stays', async () => {
  let app = await made('lacks-file')
  await run('app_files', { app, files: sent({ 'index.html': 'live' }) })
  await run('app_deploy', { app })
  await run('app_files', {
    app,
    files: sent({
      'index.html': '<script type="module" src="admin.js"></script>',
      'admin.js': "import './queue.js'",
    }),
  })
  await throws(() => run('app_deploy', { app }), 'there is no queue.js')
  equal(await version(app), 1)
})

test('a borrower release that fails leaves the home’s words as they were', async () => {
  let home = await made('book-home'), borrower = await made('book-borrower')
  let put = (app: string, content: string) =>
    run('app_files', { app, files: sent({ 'vocab.json': content }) })
  for (let app of [home, borrower]) {
    await put(app, vocabFile({ book: { title: txt } }))
    await run('app_deploy', { app })
  }
  await put(
    borrower,
    vocabFile({ book: { title: txt, isbn: txt } }, {
      shelf: { description: 'Shelf', query: '.book', view: 'gone.html' },
    }),
  )
  await throws(() => run('app_deploy', { app: borrower }), 'gone.html')
  let refused = await apply(home, { book: { isbn: '978' } })
  ok(refused.includes('unknown property: book.isbn'), refused)
})

test('a trashed app offers no command until it is restored', async () => {
  let app = await made('binned-commands')
  await run('app_files', {
    app,
    files: sent({
      'vocab.json': vocabFile({ jotting: { at: txt } }, {
        jot_it: {
          description: 'Write a jotting',
          input: { at: txt },
          required: ['at'],
          apply: { jotting: { at: '$at' } },
        },
      }),
    }),
  })
  await run('app_deploy', { app })
  let offered = async () => (await run('commands', {})).text.includes('jot_it')
  equal(await offered(), true)
  await run('app_delete', { app })
  equal(await offered(), false)
  await run('app_restore', { space: space.slug, app })
  equal(await offered(), true)
})

test('a vocabulary repair and a link cleanup keep the draft, the other files and the rows', async () => {
  let ROOT = crypto.randomUUID()
  await dir.apply({
    entities: [{ entity: { eid: ROOT }, person: {} }, {
      entity: { eid: '$root' },
      member: {
        space: (await dir.platform())!.eid,
        person: ROOT,
        role: 'owner',
      },
    }],
  }, { 'x-yak-person': ROOT, 'x-yak-role': 'owner' })
  let app = await made('kept-through-repair')
  await run('app_files', {
    app,
    files: sent({
      'nav.js': "a.href = 'news.html'",
      'news.html': '<h1>News</h1>',
    }),
  })
  await run('app_deploy', { app })
  await apply(app, { doc: { title: 'Keep this' } })
  let rows = () => rowsOf(app, '/query?q=.doc')
  let kept = await rows()
  ok(kept.includes('Keep this'), kept)
  let draft = (await run('app_files', {
    app,
    path: 'index.html',
    content: 'private',
  })).value!.draft
  let identity = async () => (await dir.app(space, app))!
  let live = async () =>
    (await dir.deployAt(await identity(), (await version(app))!))!.files
  let before = await live()
  let platform = (args: Record<string, unknown>) =>
    call({ env, dir, person: ROOT }, 'app_deploy', {
      space: space.slug,
      app,
      message: 'Tidy the live release for this check.',
      ...args,
    })
  await platform({ clean_page_links: 'release', base: 1 })
  let cleaned = await live()
  ok(cleaned['nav.js'] != before['nav.js'])
  equal(cleaned['news.html'], before['news.html'])
  await platform({
    repair_vocab:
      '{"$defs":{"bread":{"properties":{"name":{"type":"string"}}}}}',
    base: 2,
  })
  let { ['vocab.json']: words, ...rest } = await live()
  ok(words)
  equal(rest, cleaned)
  equal((await dir.drafts(await identity())).map((d) => d.eid), [draft])
  equal(await rows(), kept)
})

test('a file goes from one draft to another by its sha, and only one the app holds does', async () => {
  let app = await made('copied-by-sha')
  // As a caller finds them: a list names every file's sha, a picture's too.
  let listed = async (draft: string) => {
    let out = await run('app_files', { app, op: 'list', draft })
    let files = out.value!.files as { path: string; sha: string }[]
    return Object.fromEntries(files.map((f) => [f.path, f.sha]))
  }
  let bytes = new Uint8Array(50_000).map((_, i) => i % 251)
  let base64 = btoa(String.fromCharCode(...bytes))
  let first = await run('app_files', {
    app,
    files: [{ path: 'one.bin', base64 }, { path: 'gone.txt', content: 'old' }],
  })
  let from = String(first.value!.draft)
  let { 'one.bin': sha, 'gone.txt': old } = await listed(from)
  let copy = await run('app_files', {
    app,
    draft: 'new',
    files: [{ path: '/two.bin', sha }, { path: 'index.html', content: 'hi' }],
  })
  let into = String(copy.value!.draft)
  ok(into != from)
  ok(copy.text.includes(`two.bin — 50000 bytes, sha256 ${sha}`), copy.text)
  equal(await listed(into), {
    'two.bin': sha,
    'index.html': await digest(new TextEncoder().encode('hi')),
  })
  // One its history alone still names.
  await run('app_files', { app, draft: from, path: 'gone.txt', content: 'new' })
  let fan = await run('app_files', {
    app,
    draft: 'new',
    files: [{ path: 'back.txt', sha: old }],
    drafts: [{ files: [{ path: 'a.bin', sha }] }, {
      files: [{ path: 'b.txt', content: 'b' }],
    }],
  })
  let [a, b] = fan.value!.drafts as string[]
  equal(await listed(a), { 'back.txt': old, 'a.bin': sha })
  equal((await listed(b))['back.txt'], old)
  // The bucket is shared, so another app's bytes are not this one's to name.
  let other = await made('copied-other')
  await throws(
    () => run('app_files', { app: other, files: [{ path: 'x.bin', sha }] }),
    `holds no file with sha256 ${sha}`,
  )
})
