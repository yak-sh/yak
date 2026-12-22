import * as io from '@yaks/file/io'
import { command as processCommand } from '@yaks/process/command'
// The codebase, read into a graph: a read-only @yaks/mirror binding over the
// files Git tracks in one checkout.
//
// The files own the code, so the binding only reads. What it remembers of each
// file is the blob id its module records, which is also what makes a sync
// incremental: a file whose blob still matches is not read again, and a full
// read of an unchanged tree writes nothing.
//
// Every id is derived from the vocabulary's declared identities (@yaks/graph
// `identities`): a module is its `file{path, root}` (@yaks/file), rooted in the
// repository, a symbol its module and name, a package its name. So reading the same tree twice is one set of
// entities, and nothing here invents an id.
//
// Nothing is ever deleted. A path or an export name comes back often, so what
// is gone has its components cleared instead: the entity stays, empty, and a
// later read fills it in.
// Import links are cleared the same way, with @yaks/edge's `unlink`.

import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { localFilesystem } from '@yaks/git/host'
import { identities } from '@yaks/graph/identity'
import { signed } from '@yaks/graph/provenance'
import type { Actor } from '@yaks/graph'
import { line } from '@yaks/query'
import { link, unlink } from '@yaks/edge'
import type { Binding } from '@yaks/mirror'
import { blobOf } from '@yaks/mirror'
import {
  type DocNode,
  exportsOf,
  header,
  isCode,
  isMarkdown,
  type Manifest,
  manifest,
  manifests,
  markdown,
  owner,
  resolve,
  specifiers,
} from './read.ts'

let str = (v: unknown) => v == null ? '' : String(v)
let comp = (b: Bundle, name: string) => b[name] as Comp | undefined

/** A command run in a directory: whether it succeeded and what it printed.
 * Where a sync starts `git` and `deno doc`, so a caller can stand in for
 * both. */
export type Run = (
  cmd: string,
  args: string[],
  cwd: string,
) => Promise<{ ok: boolean; out: string; err: string }>

let command: Run = async (cmd, args, cwd) => {
  let out = await processCommand(cmd, {
    args,
    cwd,
    env: { NO_COLOR: '1' },
    stdout: 'piped',
    stderr: 'piped',
  }).output()
  let text = (bytes: Uint8Array) => new TextDecoder().decode(bytes)
  return { ok: out.success, out: text(out.stdout), err: text(out.stderr) }
}

// What a command printed; a failure throws with its stderr.
let printed = async (run: Run, cmd: string, args: string[], cwd: string) => {
  let { ok, out, err } = await run(cmd, args, cwd)
  if (!ok) throw new Error(`${cmd} ${args[0]}: ${err.trim()}`)
  return out
}

/** The checkout `cwd` is in: its root, and its repository's common Git
 * directory, both canonical. */
export let checkout = async (
  cwd: string,
  run: Run = command,
): Promise<{ root: string; common: string }> => {
  let [top, git] = (await printed(run, 'git', [
    'rev-parse',
    '--path-format=absolute',
    '--show-toplevel',
    '--git-common-dir',
  ], cwd)).trim().split('\n')
  return { root: await io.realPath(top), common: await io.realPath(git) }
}

/** Which tracked files are code: TS/JS modules, markdown, package manifests
 * and vocabularies, outside any `vendor` directory. */
export let covered = (path: string): boolean =>
  !/(^|\/)(vendor|node_modules)\//.test(path) &&
  (isCode(path) || isMarkdown(path) ||
    /(^|\/)(deno|package|vocab)\.json$/.test(path))

/**
 * The exports of many modules at once. `deno doc` refuses a whole batch when
 * one module in it cannot be resolved, so a refused module is set aside —
 * named in `refused`, read for everything but its exports — and the rest are
 * asked again.
 */
export let exported = async (
  root: string,
  paths: string[],
  run: Run = command,
): Promise<{ nodes: Record<string, DocNode>; refused: string[] }> => {
  let refused: string[] = []
  let left = paths.filter(isCode)
  while (left.length) {
    let out = await run('deno', ['doc', '--json', '-q', ...left], root)
    if (out.ok) {
      let json = JSON.parse(out.out)
      return { nodes: json.nodes ?? {}, refused }
    }
    // deno doc names the module it could not resolve from as a file URL.
    let err = out.err
    let bad = [...err.matchAll(/from 'file:\/\/([^']+)'/g)]
      .map((m) => m[1].slice(root.length + 1))
      .find((p) => left.includes(p))
    if (!bad) throw new Error(`deno doc: ${err.trim()}`)
    refused.push(bad)
    left = left.filter((p) => p != bad)
  }
  return { nodes: {}, refused }
}

/** What a sync of one checkout did, beyond what the mirror reports. */
export type Read = {
  modules: number
  symbols: number
  imports: number
  packages: number
  refused: string[]
}

/** The most bundles one transaction carries. */
let BATCH = 1000

/**
 * The binding for one checkout. `full` forgets what was read, so every file
 * is read again; `read` accumulates what the reads found into `said`.
 */
export let codeMirror = async (
  g: Graph,
  cwd: string,
  opts: { full?: boolean; actor?: Actor | null; run?: Run } = {},
): Promise<{ binding: Binding; said: Read; root: string }> => {
  let run = opts.run ?? command
  let { root, common } = await checkout(cwd, run)
  let derive = identities(g.vocab)
  // The id a component's declared identity gives these values; a graph whose
  // vocabulary declares no such identity cannot hold a codebase.
  let ids = (name: string, c: Comp): Eid => {
    let d = derive[name]
    if (!d) throw new Error(`this graph declares no identity for ${name}`)
    return d(c, { entity: { eid: '' }, [name]: c })
  }
  let workspace = (await localFilesystem(g)).entity.eid
  let repository = ids('repository', { workspace, common })
  let apply = async (bundles: Bundle[]) => {
    for (let i = 0; i < bundles.length; i += BATCH) {
      await g.apply(signed(bundles.slice(i, i + BATCH), opts.actor ?? null), {
        trusted: true,
      })
    }
  }
  await apply([{
    entity: { eid: repository },
    repository: { workspace, common },
  }])

  // Regular files only: a symlink's blob is the path it points at, and a
  // submodule is somebody else's tree.
  let tracked = (await printed(run, 'git', ['ls-files', '-s', '-z'], root))
    .split('\0')
    .filter((l) => /^100/.test(l)).map((l) => l.slice(l.indexOf('\t') + 1))
    .filter(covered)
  let isTracked = new Set(tracked)
  let text = (path: string) => io.readTextFileSync(`${root}/${path}`)
  let pkgs = tracked.filter(manifests).flatMap((p) => {
    try {
      return [manifest(p, text(p))].filter((m): m is Manifest => !!m)
    } catch {
      return []
    }
  })
  let moduleOf = (path: string): Eid => ids('file', { path, root: repository })
  let packageOf = (name: string): Eid => ids('package', { name })

  // What the graph read last time, kept for the read below: every module of
  // this repository, by path.
  let known = new Map<string, Bundle>()
  let said: Read = {
    modules: 0,
    symbols: 0,
    imports: 0,
    packages: 0,
    refused: [],
  }

  let read = async (paths: string[], gone: string[]) => {
    let here = paths.filter((p) => !gone.includes(p))
    let mods = new Set([...paths.map(moduleOf)])
    let { nodes, refused } = await exported(root, here, run)
    said.refused = refused
    let bundles: Bundle[] = []
    let later: Bundle[] = []

    // Packages first, so a module's reference to one lands on an entity that
    // exists; and each manifest that moved clears the package it used to be.
    let wasPkgs = await g.read('.package')
    for (let path of paths.filter(manifests)) {
      let m = moduleOf(path)
      let now = pkgs.find((p) => p.path == path && !gone.includes(path))
      for (let old of wasPkgs) {
        let c = comp(old, 'package')!
        if (c.manifest == m && c.name != now?.name) {
          bundles.push({ entity: old.entity, package: null, doc: null })
        }
      }
      if (!now) continue
      said.packages++
      bundles.push({
        entity: { eid: packageOf(now.name) },
        package: { name: now.name, version: now.version ?? null, manifest: m },
        doc: { title: now.name, body: now.description ?? null },
      })
    }
    let pkgOf = (path: string) => {
      let p = owner(path, pkgs)
      return p ? packageOf(p.name) : null
    }
    // The exports and imports each module had, so what it no longer has is
    // cleared rather than left behind.
    let wasSyms = (await g.read('.symbol')).filter((b) =>
      mods.has(str(comp(b, 'symbol')?.module))
    )
    let wasLinks = (await g.read('.imports&?edge')).filter((b) =>
      mods.has(str(comp(b, 'edge')?.from))
    )
    let keep = new Set<Eid>()

    for (let path of paths) {
      let m = moduleOf(path)
      if (gone.includes(path)) {
        bundles.push({
          entity: { eid: m },
          file: null,
          module: null,
          doc: null,
        })
        continue
      }
      let body = text(path)
      let md = isMarkdown(path) ? markdown(path, body) : undefined
      said.modules++
      bundles.push({
        entity: { eid: m },
        file: { path, root: repository },
        module: { blob: await blobOf(body), package: pkgOf(path) },
        doc: md ?? { title: path, body: header(body) || null },
      })
      for (let e of exportsOf(nodes, `file://${root}/${path}`)) {
        let s = ids('symbol', { module: m, name: e.name })
        keep.add(s)
        said.symbols++
        later.push({
          entity: { eid: s },
          symbol: { module: m, name: e.name, kind: e.kind, line: e.line },
          doc: { title: e.name, body: e.doc || null },
        })
      }
      if (!isCode(path)) continue
      for (let spec of specifiers(body)) {
        let to = resolve(spec, path, pkgs)
        if (!to || to == path || !isTracked.has(to)) continue
        let l = link(m, 'imports', moduleOf(to))
        keep.add(l.entity.eid)
        said.imports++
        later.push(l)
      }
    }
    for (let b of wasSyms) {
      if (!keep.has(b.entity.eid)) {
        later.push({ entity: b.entity, symbol: null, doc: null })
      }
    }
    for (let b of wasLinks) {
      if (!keep.has(b.entity.eid)) {
        let e = comp(b, 'edge')!
        later.push(unlink(str(e.from), 'imports', str(e.to)))
      }
    }

    // A manifest that came or went moves every file under it: re-point the
    // modules nobody read this time.
    if (paths.some(manifests)) {
      for (let [path, b] of known) {
        if (mods.has(b.entity.eid)) continue
        let want = pkgOf(path)
        if (str(comp(b, 'module')?.package) != str(want)) {
          bundles.push({ entity: b.entity, module: { package: want } })
        }
      }
    }
    await apply([...bundles, ...later])
  }

  let binding: Binding = {
    name: 'code',
    files: async () => {
      let out = new Map<string, string>()
      for (let path of tracked) out.set(path, await blobOf(text(path)))
      return out
    },
    read,
    agreed: async () => {
      known.clear()
      for (let b of await g.read(line`.file.root=${repository}&?module`)) {
        let path = str(comp(b, 'file')?.path)
        if (path && comp(b, 'module')) known.set(path, b)
      }
      // A full read forgets every blob, so every file reads as moved, while a
      // file that is gone is still known to have been here.
      return new Map(
        [...known].map((
          [path, b],
        ) => [path, { blob: opts.full ? '' : str(comp(b, 'module')?.blob) }]),
      )
    },
  }
  return { binding, said, root }
}
