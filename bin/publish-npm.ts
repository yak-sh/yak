// Publish JSR's JavaScript and declarations under @yaks on npm. Both
// registries use the dependency pins set at release.
import { glob } from 'node:fs/promises'
import cli from '../packages/cli/npm.json' with { type: 'json' }
import { released } from '../packages/cli/release.ts'
import release from '../packages/cli/release.json' with { type: 'json' }

let NPM = 'https://registry.npmjs.org'
let JSR = 'https://npm.jsr.io'
let PREFIX = '@jsr/yaks__'
let root = new URL('../', import.meta.url)

type Versions = Readonly<Record<string, string>>
type Manifest = {
  name: string
  version: string
  dependencies?: Record<string, string>
  _jsr_revision?: number
  [field: string]: unknown
}
type Artifact = {
  name: string
  version: string
  tarball: string
  deps: string[]
}

let mirror = (name: string) => PREFIX + name.slice('@yaks/'.length)
let original = (name: string) => name.replace(PREFIX, '@yaks/')

/// native({name: '@jsr/yaks__a', version: '0.2.7', dependencies: {'@jsr/yaks__b': '^0.2.7', '@jsr/std__path': '1.1.2'}, _jsr_revision: 11}, 'MIT') -> {name: '@yaks/a', version: '0.2.7', license: 'MIT', dependencies: {'@yaks/b': '0.2.7', '@jsr/std__path': '1.1.2'}}
export let native = (pkg: Manifest, license: string): Manifest => {
  let { _jsr_revision: _revision, dependencies, ...fields } = pkg
  return {
    ...fields,
    name: original(pkg.name),
    license,
    dependencies: Object.fromEntries(
      Object.entries(dependencies ?? {}).map(([name, pin]) => [
        original(name),
        name.startsWith(PREFIX) ? pkg.version : pin,
      ]),
    ),
  }
}

let registry = async (url: string) => {
  let response = await fetch(url)
  if (response.status == 404) {
    await response.body?.cancel()
    return null
  }
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`)
  return await response.json()
}

let published = (name: string, version: string) =>
  registry(`${NPM}/${encodeURIComponent(name)}/${version}`)

let artifact = async (name: string, version: string): Promise<Artifact> => {
  // The compatibility registry caches its package listing at the edge.
  // Give each release a fresh listing as soon as JSR publishes it.
  let page = await registry(
    `${JSR}/${encodeURIComponent(mirror(name))}?version=${version}`,
  )
  let row = page?.versions?.[version]
  if (!row) throw new Error(`${name}@${version} has no JSR tarball`)
  return {
    name,
    version,
    tarball: row.dist.tarball,
    deps: Object.keys(row.dependencies ?? {}).map(original),
  }
}

// Order the npm upload by the published artifact, not the current checkout's
// manifest, so a retry uses exactly the dependencies customers will install.
let dependencyOrder = (pending: Artifact[]) => {
  let seen = new Set<string>()
  let queue = new Map(pending.map((pkg) => [pkg.name, pkg]))
  let ordered: Artifact[] = []
  let visit = (pkg: Artifact) => {
    if (!queue.has(pkg.name)) return
    if (seen.has(pkg.name)) {
      throw new Error(`npm publication cycle at ${pkg.name}@${pkg.version}`)
    }
    seen.add(pkg.name)
    for (let name of pkg.deps) {
      let dep = queue.get(name)
      if (dep) visit(dep)
    }
    seen.delete(pkg.name)
    queue.delete(pkg.name)
    ordered.push(pkg)
  }
  for (let pkg of pending) visit(pkg)
  return ordered
}

let extract = async (url: string, dir: string) => {
  let response = await fetch(url)
  if (!response.ok || !response.body) {
    throw new Error(`${url}: could not download tarball (${response.status})`)
  }
  let child = new Deno.Command('tar', {
    args: ['-xzf', '-', '-C', dir],
    stdin: 'piped',
  }).spawn()
  let [, status] = await Promise.all([
    response.body.pipeTo(child.stdin),
    child.status,
  ])
  if (!status.success) throw new Error(`Could not extract ${url}`)
}

// The JS mirror supplies the library exports. The npm bin supplies the
// runtime and runs the same pinned JSR command as the Deno installer.
let cliBin = async (dir: string) => {
  for (let path of Object.values(cli.bin)) {
    let file = `${dir}/${path}`
    await Deno.copyFile(new URL(`packages/cli/${path}`, root), file)
    await Deno.chmod(file, 0o755)
  }
  await Deno.writeTextFile(
    `${dir}/yak.runtime.json`,
    JSON.stringify({ ...released, nodeModulesDir: 'none' }) + '\n',
  )
}

let stage = async (pkg: Artifact, dir: string) => {
  await extract(pkg.tarball, dir)
  let path = `${dir}/package/package.json`
  let manifest = JSON.parse(await Deno.readTextFile(path)) as Manifest
  if (manifest.name != mirror(pkg.name) || manifest.version != pkg.version) {
    throw new Error(`Unexpected tarball contents at ${pkg.tarball}`)
  }
  let workspace = new URL(`packages/${pkg.name.slice(6)}/package.json`, root)
  let { description, license, repository } = JSON.parse(
    await Deno.readTextFile(workspace),
  )
  let npm = native(manifest, license)
  let command = pkg.name == '@yaks/cli' ? cli : null
  if (command) await cliBin(`${dir}/package`)
  manifest = {
    ...npm,
    ...command,
    dependencies: { ...npm.dependencies, ...command?.dependencies },
    description,
    repository: repository ?? 'https://github.com/yak-sh/yak.git',
  }
  await Deno.writeTextFile(path, JSON.stringify(manifest, null, 2) + '\n')
  await Deno.copyFile(new URL('LICENSE', root), `${dir}/package/LICENSE`)
  for await (
    let file of glob('**/*.{js,jsx,ts,tsx,mjs,mts,cjs,cts}', {
      cwd: `${dir}/package`,
    })
  ) {
    let source = `${dir}/package/${file}`
    let text = await Deno.readTextFile(source)
    if (text.includes(PREFIX)) {
      await Deno.writeTextFile(source, text.replaceAll(PREFIX, '@yaks/'))
    }
  }
}

let upload = async (pkg: Artifact, dry: boolean) => {
  let dir = await Deno.makeTempDir({ prefix: 'yaks-npm-' })
  try {
    await stage(pkg, dir)
    let args = dry ? ['pack', '--dry-run', '--json'] : [
      'publish',
      '--access',
      'public',
      '--registry',
      NPM,
    ]
    let run = await new Deno.Command('npm', {
      args: [...args, '--ignore-scripts'],
      cwd: `${dir}/package`,
      stdout: dry ? 'null' : 'inherit',
      stderr: 'inherit',
    }).spawn().status
    if (!run.success) {
      throw new Error(`npm ${args[0]} failed for ${pkg.name}@${pkg.version}`)
    }
    if (dry) console.log(`Packed ${pkg.name}@${pkg.version}`)
  } finally {
    await Deno.remove(dir, { recursive: true })
  }
}

export let publishNpm = async (versions: Versions, dry = false) => {
  let pending = await Promise.all(
    Object.entries(versions).map(async ([name, version]) =>
      !dry && await published(name, version)
        ? null
        : await artifact(name, version)
    ),
  )
  for (let pkg of dependencyOrder(pending.flatMap((pkg) => pkg ?? []))) {
    await upload(pkg, dry)
  }
}

if (import.meta.main) await publishNpm(release, Deno.args.includes('--dry-run'))
