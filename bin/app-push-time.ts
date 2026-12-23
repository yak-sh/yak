#!/usr/bin/env -S deno run -A
// Where a `git push` of a real app spends its time, from push to live: some of
// this repository's own apps (apps/), each pushed to the checks space's
// repository as a new app (ship), then one edit to its module script and its
// page pushed RUNS times (edit). The clock stops when the page answers with
// the push's marker. The last edit's heaviest statement in each stage, by its
// shape, rides beside the timings (`heaviest`). Each push's `Server-Timing` (git_door.ts) says where the
// push went: `accept` is the release, and `total` minus `accept` is reading
// and unpacking the pack. The page is asked for from the push's start, since
// a release goes live before the push answers. One row per app is
// appended to bench/app-pushes.jsonl (or $APP_PUSH_RECORD).
//
//   deno run -A bin/app-push-time.ts                 # the default apps
//   APPS=vale RUNS=3 deno run -A bin/app-push-time.ts
//
// The grant is the app-deploy bench's (bin/app-deploy-time.ts): a one-hour
// grant narrowed to the checks space, held in memory, handed to git through
// its environment, and revoked at the end. Each app moves to recoverable
// trash at the end, unless KEEP is set.
import { join } from '@std/path'
import { VOCABS } from '@yaks/platform/names'
import { read } from '@yaks/yaml'
import {
  connector,
  medians,
  mint,
  stages,
  stats,
  yak,
} from './app-deploy-time.ts'

let space = 'checks'
let host = Deno.env.get('HOST') ?? 'yaks.app'
let runs = Number(Deno.env.get('RUNS') ?? 2)
// KEEP=1 leaves each app live, its address printed, to look at after.
let keep = !!Deno.env.get('KEEP')
// Plain files; a page on the toolkit and Preact; a toolkit site with a worker;
// a large game on three.js and most of the toolkit.
let apps = (Deno.env.get('APPS') ?? 'allfornothing,packing,church-website,vale')
  .split(',')
let root = new URL('..', import.meta.url).pathname
let record = Deno.env.get('APP_PUSH_RECORD') ??
  join(root, 'bench/app-pushes.jsonl')
let tag = crypto.randomUUID().slice(0, 6)

let timingOf = (trace: string) =>
  [...trace.matchAll(/<= Recv header: server-timing: (.*)/gi)].at(-1)?.[1] ??
    null
let pushTiming = (trace: string) => stages(timingOf(trace))

// Each stage's heaviest statement (`<stage>_heaviest`), by its shape.
let heaviest = (trace: string) =>
  Object.fromEntries(
    [...(timingOf(trace) ?? '').matchAll(
      /(\w+)_heaviest;dur=\d+;desc="([^"]*)"/g,
    )]
      .map(([, stage, shape]) => [stage, shape]),
  )

class CommandFailed extends Error {
  constructor(cmd: string, arg: string, stderr: string) {
    super(
      `${cmd} ${arg}: ${
        stderr.split('\n').filter((l) => !/^\d\d:/.test(l)).join(' ').slice(
          -600,
        )
      }`,
    )
    this.timing = pushTiming(stderr)
  }
  timing: ReturnType<typeof stages>
}

let run = async (
  cmd: string,
  args: string[],
  { cwd, env }: { cwd?: string; env?: Record<string, string> } = {},
) => {
  let out = await new Deno.Command(cmd, {
    args,
    cwd,
    env,
    stdout: 'piped',
    stderr: 'piped',
  }).output()
  let said = new TextDecoder()
  if (!out.success) {
    throw new CommandFailed(cmd, args[0], said.decode(out.stderr))
  }
  return { out: said.decode(out.stdout), err: said.decode(out.stderr) }
}

// git reads the Basic credential from its environment, never argv.
let gitEnv = (bearer: string) => ({
  GIT_CONFIG_COUNT: '1',
  GIT_CONFIG_KEY_0: 'http.extraHeader',
  GIT_CONFIG_VALUE_0: `Authorization: Basic ${btoa(`x:${bearer}`)}`,
  GIT_TERMINAL_PROMPT: '0',
})

// The files git keeps of an app: its pictures and fonts are not in git
// (apps/.gitignore), so a push from here carries its code.
// WITHOUT=worker.js leaves those paths, from each app's root, out of the
// push: Vale's page alone, with no server code to bundle.
let without = new Set(
  (Deno.env.get('WITHOUT') ?? '').split(',').filter(Boolean),
)
let tracked = async (name: string) =>
  (await run('git', ['ls-files', '-z', `apps/${name}`], { cwd: root })).out
    .split('\0').filter((path) =>
      path && !without.has(path.slice(`apps/${name}/`.length))
    )

// The first module script the page loads, which an edit touches.
let script = (html: string) =>
  /<script[^>]*type=["']?module["']?[^>]*src=["']?\.?\/?([^"' >]+)/i.exec(html)
    ?.[1] ?? null

// The page a push marks, and where the app answers it, for an app whose
// worker answers its pages from files of other names.
let pages: Record<string, { file: string; at: string }> = {
  crayonbloom: { file: 'studio.html', at: 'studio' },
}
let pageOf = (name: string) => pages[name] ?? { file: 'index.html', at: '' }

let url = (slug: string, at = '') => `https://${space}.${host}/${slug}/${at}`

let live = async (at: string, marker: string, t0: number) => {
  let until = performance.now() + 120_000
  for (;;) {
    let res = await fetch(at, { cache: 'no-store' })
    let body = await res.text()
    if (res.ok && body.includes(marker)) return performance.now() - t0
    if (performance.now() > until) throw new Error(`not live: ${at}`)
    await new Promise((r) => setTimeout(r, 25))
  }
}

// One push until live: its wall time, its Server-Timing, and live.
let push = async (
  repo: string,
  env: Record<string, string>,
  slug: string,
  at: string,
  marker: string,
  message: string,
) => {
  await run('git', ['add', '-A'], { cwd: repo })
  await run('git', ['commit', '-qm', message], { cwd: repo })
  for (let attempt = 1;; attempt++) {
    let t0 = performance.now()
    // A release goes live before the push answers (D-499), so the page is
    // asked for from the start.
    let going = live(at, marker, t0)
    going.catch(() => {})
    try {
      // The clone's hooks belong to whoever runs the bench
      // (init.templateDir); they are not part of what it measures.
      let { err } = await run(
        'git',
        ['push', '-q', '--no-verify', 'origin', 'HEAD:main'],
        {
          cwd: repo,
          env: { ...env, GIT_TRACE_CURL: '1', GIT_TRACE_CURL_NO_DATA: '1' },
        },
      )
      let wall = performance.now() - t0
      return {
        push: wall,
        live: await going,
        timing: pushTiming(err),
        heaviest: heaviest(err),
      }
    } catch (e) {
      // Others push to the same space: its main moved since this clone
      // read it, so the push goes again on top.
      if (attempt == 3 || !(e instanceof CommandFailed) || !lost(e.message)) {
        throw e
      }
      console.error(`${slug}: main moved, pushing again on top`)
      await run('git', ['fetch', '-q', 'origin', 'main'], { cwd: repo, env })
      await run('git', ['rebase', '-q', 'origin/main'], { cwd: repo })
    }
  }
}

// A push refused because the space's main moved under it.
let lost = (said: string) =>
  /fetch first|non-fast-forward|a release or branch moved/.test(said)

let mark = (html: string, marker: string) =>
  html.replace(/<!--push [^>]*-->/, '') + `\n<!--push ${marker}-->\n`

let measure = async (
  call: ReturnType<typeof connector>,
  repo: string,
  env: Record<string, string>,
  name: string,
) => {
  let slug = `push-${name}-${tag}`.slice(0, 40)
  await call('app_new', {
    slug,
    title: `Push timing: ${name}`,
    space,
    access: 'public',
  })
  try {
    let dir = join(repo, 'apps', slug)
    let files = await tracked(name)
    let bytes = 0
    for (let path of files) {
      if (!(await Deno.lstat(join(root, path))).isFile) continue
      let relative = path.slice(`apps/${name}/`.length)
      let to = join(dir, relative)
      await Deno.mkdir(join(to, '..'), { recursive: true })
      if (VOCABS.includes(relative)) {
        // Each fixture is a standalone app. Its words belong to its own
        // store even when another fixture has a declaration with that name.
        let doc = read(
          await Deno.readTextFile(join(root, path)),
          relative,
        ) as Record<string, unknown>
        await Deno.writeTextFile(
          to,
          JSON.stringify({ ...doc, local: true }, null, 2) + '\n',
        )
      } else await Deno.copyFile(join(root, path), to)
      bytes += (await Deno.stat(to)).size
    }
    let { file, at } = pageOf(name)
    let address = url(slug, at)
    let page = join(dir, file)
    let html = await Deno.readTextFile(page)
    let m = `ship-${tag}`
    await Deno.writeTextFile(page, mark(html, m))
    let ship = await push(
      repo,
      env,
      slug,
      address,
      m,
      `Ship ${name} for push timing`,
    )
    console.log(
      `${name}: ship push ${Math.round(ship.push)} live ${
        Math.round(ship.live)
      }`,
    )
    let entry = script(html)
    let edits = []
    for (let i = 0; i < runs; i++) {
      let e = `edit${i}-${tag}`
      if (entry) {
        let src = join(dir, entry.replace(/\.js$/, '.ts'))
        let to = await Deno.stat(src).then(() => src, () => join(dir, entry))
        await Deno.writeTextFile(to, `\n// ${e}\n`, { append: true })
      }
      await Deno.writeTextFile(page, mark(await Deno.readTextFile(page), e))
      let one = await push(
        repo,
        env,
        slug,
        address,
        e,
        `Edit ${name} for push timing`,
      )
      console.log(
        `${name}: edit push ${Math.round(one.push)} live ${
          Math.round(one.live)
        }`,
      )
      edits.push(one)
    }
    return {
      at: new Date().toISOString(),
      host,
      app: name,
      files: files.length,
      bytes,
      script: entry,
      ship: { push: Math.round(ship.push), live: Math.round(ship.live) },
      edit: {
        push: stats(edits.map((x) => x.push)),
        live: stats(edits.map((x) => x.live)),
      },
      timing: { ship: ship.timing, edit: medians(edits.map((x) => x.timing)) },
      heaviest: edits.at(-1)?.heaviest ?? ship.heaviest,
    }
  } finally {
    if (keep) console.log(`kept ${url(slug, pageOf(name).at)}`)
    else {
      await call('app_delete', { app: slug, space }).catch((e) =>
        console.error(`app_delete failed for ${space}/${slug}: ${e}`)
      )
    }
  }
}

export let main = async () => {
  let { bearer, id } = await mint()
  let call = connector(bearer)
  let env = gitEnv(bearer)
  let repo = await Deno.makeTempDir({ dir: join(root, '.scratch') })
  try {
    let t0 = performance.now()
    await run('git', ['clone', '-q', `https://${space}.${host}/.git`, repo], {
      env,
    })
    console.log(`clone ${Math.round(performance.now() - t0)} ms`)
    await run('git', ['config', 'user.email', 'checks@bot.yak.sh'], {
      cwd: repo,
    })
    await run('git', ['config', 'user.name', 'Push timing'], { cwd: repo })
    for (let name of apps) {
      let began = performance.now()
      try {
        let row = await measure(call, repo, env, name)
        await Deno.writeTextFile(record, JSON.stringify(row) + '\n', {
          append: true,
        })
        console.log(JSON.stringify(row.timing))
      } catch (e) {
        let error = (e instanceof Error ? e.message : String(e))
          .split('\n').filter((l) => !/^\d\d:/.test(l)).join(' ').slice(-300)
        console.error(`${name}: ${error}`)
        // A push that never went live is a row too: what it said, and when.
        let failed = {
          at: new Date().toISOString(),
          host,
          app: name,
          error,
          after: Math.round(performance.now() - began),
          ...e instanceof CommandFailed ? { timing: e.timing } : {},
        }
        await Deno.writeTextFile(record, JSON.stringify(failed) + '\n', {
          append: true,
        })
        // The clone's tip may be ahead of the space's main now.
        await run('git', ['fetch', '-q', 'origin', 'main'], { cwd: repo, env })
        await run('git', ['reset', '-q', '--hard', 'origin/main'], {
          cwd: repo,
        })
        await run('git', ['clean', '-qfdx'], { cwd: repo })
      }
    }
  } finally {
    await Deno.remove(repo, { recursive: true })
    await yak('grant', '--revoke', id).catch((e) =>
      console.error(`revoking the timing grant failed: ${e}`)
    )
  }
}

if (import.meta.main) await main()
