#!/usr/bin/env -S deno run --allow-read --allow-write --allow-env --allow-run --allow-sys=uid --allow-net=api.jsr.io
// bin/release — cut one version of the published @yaks package set.
//
// Each member already on JSR, and each workspace package it needs, ships at
// the same version. bin/publish.ts resolves every sibling import to that
// version and Deno publishes the packages in dependency order.
//
//   bin/release.ts plan          # what the next patch release would publish
//   bin/release.ts plan 0.3.0    # what that release would publish
//   bin/release.ts 0.2.34        # write the versions, commit, land and tag
//
// The release writes package.json, lockfiles and @yaks/cli's release list.
// It lands under yak's shared lock and tags the commit origin holds. Pushing
// the tag starts the JSR publish. Each package first needs a page linked to
// this repository, so that GitHub's identity can publish it.
//
//   git push origin v0.2.34

import { newest, read, REPO, row } from './jsr.ts'
import { versions } from './release-packages.ts'
import { members } from '@yaks/cli/dependencies'
import { land } from '@yaks/git/land'
export { versioned } from './release-packages.ts'

// The first top-level `"version"` line of a manifest. A regex rather than
// JSON.parse/stringify because a rewrite must move one field and leave every
// other byte — key order, comments' absence, trailing newline — alone.
export let VERSION = /^(\s*"version"\s*:\s*")([^"]*)(")/m

/// bump('{\n  "version": "0.0.0"\n}', '0.1.0') -> '{\n  "version": "0.1.0"\n}'
/// bump('{\n  "name": "x"\n}', '0.1.0') -> '{\n  "name": "x"\n}'
export let bump = (json: string, version: string) =>
  json.replace(VERSION, `$1${version}$3`)

/// semver('0.1.0') -> true
/// semver('0.1.0-rc.1') -> true
/// semver('v0.1.0') -> false
/// semver('0.1') -> false
export let semver = (v: string) => /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(v)

// Workspace members with JSR options (a deno.json); npm-only members have none.
export let configs = async (root = '.') => {
  let out: string[] = []
  for (let member of members(root)) {
    let path = `${root}/${member}/deno.json`.replace('/./', '/')
    if (await Deno.stat(path).then(() => true, () => false)) out.push(path)
  }
  return out
}

/** Runtime package metadata beside its JSR-only options. */
export let manifest = async (path: string) => ({
  ...JSON.parse(await Deno.readTextFile(path)),
  ...JSON.parse(
    await Deno.readTextFile(path.replace(/deno\.json$/, 'package.json')),
  ),
})

// The members `deno publish` publishes: a name, and no `"publish": false`.
export let publishing = async (
  root = '.',
): Promise<{ name: string; config: string }[]> => {
  let out: { name: string; config: string }[] = []
  for (let path of await configs(root)) {
    let config = await manifest(path)
    if (config.name && config.publish !== false) {
      out.push({ name: config.name, config: path })
    }
  }
  return out
}

// Where a release records every package it is made of, at its version, so a
// CLI from JSR loads each plugin at that version and exempts them from Deno's
// day-long wait (packages/cli/release.ts).
export let LIST = 'packages/cli/release.json'

/// list(new Map([['@yaks/web', '0.2.18'], ['@yaks/cli', '0.2.18']])) -> '{\n  "@yaks/cli": "0.2.18",\n  "@yaks/web": "0.2.18"\n}\n'
export let list = (at: Map<string, string>) =>
  JSON.stringify(
    Object.fromEntries([...at].toSorted(([a], [b]) => a < b ? -1 : 1)),
    null,
    2,
  ) + '\n'

/** The packages named that jsr.io has no page for. */
export let unlisted = async (
  names: string[],
  get: typeof fetch = fetch,
): Promise<string[]> => {
  let pages = await Promise.all(names.map((name) => read(get, name)))
  return names.filter((_, i) => pages[i] == null)
}

type Member = {
  name: string
  listed: boolean
  held: string | null
  deps: string[]
}

let numbers = (v: string) => v.split(/[.-]/).slice(0, 3).map(Number)

/** The patch release after the newest of `versions`.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(following(['0.2.17', '0.2.24', '0.2.9']), '0.2.25')
 * ```
 */
export let following = (versions: string[]) => {
  let [x, y, z] = versions.map(numbers).reduce((a, b) => {
    let i = a.findIndex((n, i) => n != b[i])
    return i < 0 || a[i] > b[i] ? a : b
  }, [0, 0, 0])
  return `${x}.${y}.${z + 1}`
}

/** Include every listed package and its workspace dependency closure. */
export let cohort = (all: Member[]): Member[] => {
  let byName = new Map(all.map((m) => [m.name, m]))
  let picked = new Set(all.filter((m) => m.listed))
  for (let m of picked) {
    for (let dep of m.deps) {
      let member = byName.get(dep)
      if (member) picked.add(member)
    }
  }
  return all.filter((m) => picked.has(m))
}

let run = async (...args: string[]) => {
  let { code } = await new Deno.Command('git', { args }).spawn().status
  if (code) throw new Error(`git ${args.join(' ')} exited ${code}`)
}

let git = async (root: string, ...args: string[]) => {
  let { code, stdout } = await new Deno.Command('git', {
    args: ['-C', root, ...args],
    stdout: 'piped',
    stderr: 'null',
  }).output()
  return code ? null : new TextDecoder().decode(stdout)
}

let registry = async (
  root: string,
  get: typeof fetch,
): Promise<Member[]> =>
  await Promise.all((await publishing(root)).map(async ({ name, config }) => {
    let [pkg, page] = await Promise.all([manifest(config), row(get, name)])
    return {
      name,
      listed: page != null,
      held: page && newest(page),
      deps: ['dependencies', 'optionalDependencies', 'peerDependencies']
        .flatMap((group) => Object.keys(pkg[group] ?? {})),
    }
  }))

export let plan = async (
  root = '.',
  get: typeof fetch = fetch,
  version?: string,
) => {
  let all = await registry(root, get)
  version ??= following(all.flatMap((m) => m.held ?? []))
  let picked = cohort(all)
  return [
    `v${version} publishes ${picked.length}: ${
      picked.map((m) => m.name).join(' ')
    }`,
    `new on JSR: ${
      picked.filter((m) => !m.listed).map((m) => m.name).join(' ') || 'none'
    }`,
  ]
}

export let release = async (version: string, root = '.') => {
  if (!semver(version)) {
    throw new Error(`not a version: ${version} (want 0.1.0)`)
  }
  if (await git(root, 'rev-parse', '--verify', '--quiet', `v${version}`)) {
    throw new Error(`v${version} is already a release`)
  }
  let picked = cohort(await registry(root, fetch))
  if (!picked.length) throw new Error('no packages to release')
  let missing = picked.filter((m) => !m.listed).map((m) => m.name)
  if (missing.length) {
    throw new Error(
      `${missing.join(', ')}: no package on jsr.io yet. Create it there ` +
        `(deno task jsr --apply --create ${missing.join(' ')}) and link it ` +
        `to ${REPO.owner}/${REPO.name} in its settings, then release.`,
    )
  }
  let [dir, common] = (await git(
    root,
    'rev-parse',
    '--path-format=absolute',
    '--git-dir',
    '--git-common-dir',
  ) ?? '').trim().split('\n')
  if (dir == common) {
    throw new Error(
      'release from a linked worktree: main moves only by landing',
    )
  }
  let at = new Map(picked.map(({ name }) => [name, version]))
  let paths = await versions(root, at)
  await Deno.writeTextFile(`${root}/${LIST}`, list(at))
  await run('-C', root, 'add', ...paths, `${root}/${LIST}`)
  await run('-C', root, 'commit', '-m', `Release v${version}`)
  let landed = await landing(root)
  await run('-C', root, 'tag', `v${version}`, landed)
  console.log(`v${version}: ${picked.length} packages, landed and tagged.`)
  console.log(`push the tag to publish:  git push origin v${version}`)
}

// Land the release commit, rebasing as often as main moves under it: a
// version bump has no tests to re-run. Returns the sha main holds, once its
// upstream holds it too, so a tag never names a commit origin lacks.
let landing = async (root: string) => {
  for (let attempt = 0; attempt < 3; attempt++) {
    let outcome = await land({ cwd: root })
    if ('diverged' in outcome) {
      if (outcome.conflict) {
        throw new Error(
          'the release commit conflicts with main: resolve it, ' +
            '`git rebase --continue`, then release again',
        )
      }
      continue
    }
    let sent = await git(
      outcome.root,
      'merge-base',
      '--is-ancestor',
      outcome.landed,
      'HEAD@{u}',
    )
    if (sent == null) {
      throw new Error(
        `${outcome.landed} landed but did not reach main's upstream: ` +
          'land again to publish it, then tag it',
      )
    }
    return outcome.landed
  }
  throw new Error('main kept moving through three landing attempts')
}

if (import.meta.main) {
  let [version, at] = Deno.args
  if (version == 'plan') {
    if (at && !semver(at)) throw new Error(`not a version: ${at} (want 0.1.0)`)
    for (let line of await plan('.', fetch, at)) console.log(line)
  } else if (version) {
    await release(version)
  } else {
    console.error(
      'usage: bin/release.ts plan [version] | <version>   e.g. 0.2.18',
    )
    Deno.exit(2)
  }
}
