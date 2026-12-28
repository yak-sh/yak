#!/usr/bin/env -S deno run --allow-read --allow-write --allow-net=registry.cloudflare.com,api.cloudflare.com,yourname.yaks.app,yourname.yaks.fyi,yaks.app,yaks.fyi --allow-env --allow-sys=uid --allow-run=deno,node,pnpm,git,pgrep,kill,docker,env
// The one door to this Worker's wrangler: `deno task deploy:yak`,
// `deno task dev:yak` and their `-staging` variants come through here. How a
// deploy runs is @yaks/cloudflare/deploy's; this file says what is yaks.app's:
// the Workers that go live with the kernel, what its bundles read, and the
// addresses that say it is well.
import * as system from '@yaks/process/system'
import { command as spawnCommand } from '@yaks/process/command'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { installed } from '@yaks/cli/dependencies'
import {
  type Door,
  type Hosts,
  type Probe,
  wrangle,
} from '@yaks/cloudflare/deploy'
import { readiness, timed } from '@yaks/cloudflare/lanes'
import {
  bindObjectHosts,
  type ObjectHost,
  objectHostConfig,
  objectHosts,
  objectOwners,
  objectScript,
} from '@yaks/directory/object-hosts'
import { DASHBOARD_WARM_VERSION } from '@yaks/platform/routes'
import { catalogKey } from '@yaks/esbuild/plan'
import { digest } from '@yaks/graph/sha256'
import { readTextFile } from '@yaks/file/io'
import { releaseAssetKey, releaseScript } from '@yaks/web/release-assets'
import { run as publishModel } from '../model/wrangler.ts'

let root = fileURLToPath(new URL('./', import.meta.url)).replace(/\/$/, '')
let repo = fileURLToPath(new URL('../../', import.meta.url))

let generated = async (name: string, args: string[]) => {
  let result = await spawnCommand('deno', {
    args: ['run', '--no-lock', '-A', ...args],
    stdin: 'null',
    stdout: 'inherit',
  }).spawn().status
  if (!result.success) throw new Error(`${name} generation failed`)
}

let QUERY = 'query/wrangler.toml'
let FRONT = 'front/wrangler.toml'
let SITE = 'public-serving/wrangler.toml'
let LETTERS = 'letters/wrangler.toml'
let GIT = 'git/wrangler.toml'
let BUILD = 'build/wrangler.toml'
let UPKEEP = 'upkeep/wrangler.toml'
let ACCOUNT = 'account/wrangler.toml'
let STEPS = 'steps/wrangler.toml'
let MODEL = 'model/wrangler.toml'

// The kernel's modules read tracked source and the client, whose byte name
// they carry (assets.ts `planned`); the catalog and the other generated assets
// are what its upload carries. yak-front's assets are the sandbox CLI, which
// its bundle and digest read, and yak-site's are the kernel's own.
let prepare = () => {
  let made = readiness({
    dependencies: () => timed('pnpm dependencies', () => installed(repo)),
    web: () =>
      timed('Web assets', () =>
        generated('Web asset', [
          join(repo, 'packages/web/static.ts'),
          join(root, 'public/_web'),
          '@yaks/browse/web',
        ])),
    client: () =>
      timed(
        'Site assets',
        () => generated('Site asset', [join(root, 'assets.ts')]),
      ),
    cli: () =>
      timed(
        'Sandbox CLI',
        () =>
          generated('Sandbox CLI', [
            join(repo, 'packages/sandbox/cli-assets.ts'),
            repo,
            join(root, 'front/public/_cli'),
          ]),
      ),
    catalog: () =>
      timed('Compiler catalog', () =>
        generated('Compiler catalog', [
          join(repo, 'bin/compiler-packages.ts'),
        ])),
  })
  return {
    dependencies: made.dependencies,
    main: made.client,
    sibling: (config: string) => config == SITE ? made.all : made.cli,
    all: made.all,
  }
}

let hosts: Hosts = {
  owners: objectOwners,
  bind: bindObjectHosts,
  kinds: (kernel, owners) =>
    (Object.keys(objectHosts) as ObjectHost[]).filter((kind) =>
      owners[kind] == objectScript(kernel, kind)
    ),
  entry: (kind) => objectHosts[kind as ObjectHost].entry,
  config: (config, env, kernel, kind, owners, bound) =>
    objectHostConfig(config, env, kernel, kind as ObjectHost, owners, bound),
}

// Exercise the gateway as soon as a promotion can be routed. A signed-out
// Dashboard HEAD loads its route and renderer without opening a store.
let DASHBOARD_WARM: Record<string, { url: string; worker: string }> = {
  production: { url: 'https://yaks.app/checks', worker: 'yak' },
  staging: { url: 'https://yaks.fyi/checks', worker: 'yak-staging' },
}

export let warmDashboard = async (
  at: string,
  version: string,
  get: typeof fetch = fetch,
  note = console.log,
) => {
  let target = DASHBOARD_WARM[at]
  if (!target) return false
  let started = Date.now()
  try {
    let response = await get(target.url, {
      method: 'HEAD',
      redirect: 'manual',
      signal: AbortSignal.timeout(2_000),
      headers: {
        'Cloudflare-Workers-Version-Overrides': `${target.worker}="${version}"`,
        [DASHBOARD_WARM_VERSION]: version,
      },
    })
    let timing = response.headers.get('server-timing') ?? ''
    let served = /dashboard_version;desc="([^"]+)"/.exec(timing)?.[1]
    let pageModules = /(?:^|,\s*)page_modules;dur=([\d.]+)/.exec(timing)?.[1]
    let ms = Date.now() - started
    let ray = response.headers.get('cf-ray')
    note(
      `Dashboard warm ${at}: HTTP ${response.status}, ${ms} ms, version ${
        served ?? 'unreported'
      } (wanted ${version})${
        pageModules == null ? '' : `, page modules ${pageModules} ms`
      }${ray ? `, ray ${ray}` : ''}`,
    )
    await response.body?.cancel()
    return response.status == 303 && served == version && pageModules != null
  } catch {
    note(`Dashboard warm ${at}: no response in ${Date.now() - started} ms`)
    return false
  }
}

/** The compiler's catalog among the assets in `dir`, by the digest of the
 * toolkit.json beside it, which a compile asks for it by
 * (@yaks/esbuild/app-compiler `serving`). */
export let keptCatalog = async (
  dir: string,
): Promise<Record<string, string>> => {
  let kit = await readTextFile(join(dir, '_compiler/toolkit.json'))
  return { [catalogKey(await digest(kit))]: '_compiler/packages.json' }
}

// The restore door proves the held Worker started without opening the
// directory or sending a restore key. Other 403s do not prove it is held.
let restoreProbe = (host: string): Probe => ({
  url: `https://${host}/_restore/directory`,
  method: 'POST',
  expect: { status: 403, body: 'the restore key is required' },
})

// The Workers this one is a contract with, deployed from the same commit and
// to the same environment, so no Worker is ever deployed by hand: yak-out
// (outbound/) is this Worker's dispatch namespace's outbound Worker, handing
// every fetch an app makes back to this Worker's `Outbound` entrypoint;
// yak-esbuild (esbuild/) is what the ESBUILD binding compiles an app with at
// deploy (@yaks/esbuild), in a container of its own; yak-raster (raster/) is
// what the RASTER binding draws an app's icon.svg with; yak-browser (browser/)
// is what the BROWSER binding renders a draft with for app_preview;
// yak-sandbox (sandbox/) holds the Sandbox object and container the WORKBENCH
// binding names. After the kernel, yak-query binds its Store classes,
// yak-letters (letters/) its Store and its `Mail` entrypoint, yak-git (git/)
// its Store, yak-build (build/) its Store and two entrypoints, and yak-front binds the kernel and yak-query.
export let door: Door = {
  root,
  repo,
  siblings: [
    'outbound/wrangler.toml',
    'esbuild/wrangler.toml',
    'raster/wrangler.toml',
    'onnx/wrangler.toml',
    'browser/wrangler.toml',
    'sandbox/wrangler.toml',
    SITE,
    QUERY,
    LETTERS,
    GIT,
    BUILD,
    UPKEEP,
    ACCOUNT,
    STEPS,
    MODEL,
    FRONT,
  ],
  after: [QUERY, LETTERS, GIT, BUILD, UPKEEP, ACCOUNT, STEPS, MODEL, FRONT],
  refreshed: [FRONT],
  bundled: [QUERY, SITE],
  dev: [FRONT, 'wrangler.toml', QUERY, SITE],
  image: 'yak',
  assets: {
    dir: 'public',
    under: '_yak',
    // The render-blocking styles.
    first: /^(pages|style)\.[0-9a-f]{10}\.css$/,
    modules: releaseScript,
    key: releaseAssetKey,
    beside: keptCatalog,
    bucket: 'BLOBS',
  },
  hosts,
  // The executor's release is frozen once published, so a production build
  // publishes the release main names only when it serves nothing. Publishing
  // one unchanged does nothing; one changed is refused.
  executor: {
    config: '../model/wrangler.toml',
    binding: 'MODEL',
    publish: () => publishModel(['deploy']),
  },
  // The recipe box of the demo space (M-37804), whose API asks the Directory
  // for the space and its Store for the person. In the 2026-11-23 outage it
  // timed out. Staging has no `yourname` space, so there the Directory
  // answers 404.
  probes: {
    production: 'https://yourname.yaks.app/recipes/api/me',
    staging: 'https://yourname.yaks.fyi/recipes/api/me',
  },
  held: {
    variable: 'RESTORE',
    value: 'on',
    probes: {
      production: restoreProbe('yaks.app'),
      staging: restoreProbe('yaks.fyi'),
    },
  },
  prepare,
  bundle: (name, output, meta, entry, apart = []) =>
    generated(name, [join(root, 'bundle.ts'), output, meta, entry, ...apart]),
  warm: warmDashboard,
}

if (import.meta.main) system.exit(await wrangle(door, [...system.args]))
