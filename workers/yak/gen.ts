#!/usr/bin/env -S deno run --allow-read --allow-write --allow-env --allow-run=deno
// The Worker's words and wiring, out of the files they are written in and into
// what reads them (T-34606, M-34605).
//
//   deno task content          write everything below
//   gen.ts --modules           write only the modules the Worker imports
//
// Why a step at all. A Worker has no filesystem: a page, a prompt and a tool's
// description have to be in the bundle by the time the isolate starts, and the
// roster is assembled at module load. So the files are read here, where there
// is a Deno, and what the runtime sees is a projection of them.
//
// Two kinds of output, by who reads them.
//
// 1. The modules the Worker imports are made, never kept: content.ts (the
//    words), the yaks.app plugin's content.ts and guide-text.ts, and load.ts,
//    vocab-load.ts, operator-load.ts, gateway-load.ts and @yaks/operator's
//    testing-load.ts (facets as literal imports esbuild can bundle) and
//    worker-facets.ts (the Worker's own).
//    They are gitignored, and bin/workspace-dependencies writes them
//    (`--modules`) wherever the Worker is checked out, built, type-checked or
//    tested: the checkout hooks, `deno task test`, `deno task check:types`, CI
//    and Workers Builds. An edit to a page, a prompt, a persona
//    file or a manifest reaches them on the next build, and nothing can be
//    stale.
// 2. What a reader takes from git is committed: the home app's pages, released
//    at a commit (packages/admin service.ts `RELEASED`, site/mod.ts); the
//    plugin package `.agents/plugins/marketplace.json` offers; and the
//    reserved words printed into public/docs/components.md. The pre-commit
//    hook (.githooks/pre-commit) runs this whole and stages them, so they go
//    with the commit that changed what they are drawn from.
//
// The plugin's guide files ship twice: as web assets copied into public/, and
// whole in guide-text.ts, which the guide tool and the connector's resources
// hand over without a wait on the assets binding. content.ts carries only each
// page's row: the slug, title, description and brief the connector lists it by.
import * as io from '@yaks/file/io'
import * as system from '@yaks/process/system'
import { command as spawnCommand } from '@yaks/process/command'
import { front, stringify } from '@yaks/yaml'
import { contentIdentity } from '../../plugins/yaks-app/content-identity.ts'
import { fileURLToPath } from 'node:url'
import { members } from '@yaks/cli/dependencies'
import {
  connector,
  domains,
  embedding,
  mailDomains,
  payments,
  phoneConfig,
  posts,
  providing,
  sandboxPayments,
  serving,
  staffedConfig,
  worker,
} from './config.ts'
import {
  imports,
  loader,
  type Manifest,
  named,
  STORE,
  words,
  written,
} from '@yaks/workerd/gen'
import type { FacetName } from '@yaks/host'
import { vocabs } from './load-gen.ts'
import { operatorConfig as stack } from '@yaks/operator/operator-config'
import * as toolkit from '@yaks/esbuild/toolkit'
import { catalogue } from '../../plugins/yaks-app/recall.ts'
import { skillFiles } from '../../plugins/yaks-app/skill-files.ts'

let HERE = new URL('.', import.meta.url)
let TARGET = new URL('content.ts', HERE)
let LOAD = new URL('load.ts', HERE)
// load.ts's words alone, for code that only asks which exist (vocab.ts).
let WORDS = new URL('vocab-load.ts', HERE)
let GATEWAY = new URL('gateway-load.ts', HERE)
let OPERATED = new URL('operator-load.ts', HERE)
let FIXTURE = new URL('../../packages/operator/testing-load.ts', HERE)
let WORKER = new URL('worker-facets.ts', HERE)
let PLUGIN = new URL('../../plugins/yaks-app/', HERE)
let GUIDE_CONTENT = new URL('content.ts', PLUGIN)
let GUIDE_TEXT = new URL('guide-text.ts', PLUGIN)
let RECALL_JSON = new URL('recall.generated.json', PLUGIN)

let refuse = (why: string): never => {
  console.error(why)
  return system.exit(1)
}

// Every file of a kind, by name, so the emitted module is stable whatever
// order the directory hands them back in.
let filesIn = (dir: URL, ext: string) =>
  [...io.readDirSync(dir)]
    .map((e) => e.name)
    .filter((n) => n.endsWith(ext))
    .sort()

let said = (v: unknown, where: string): string =>
  typeof v == 'string' && v.trim() ? v : refuse(`${where} is missing`)

/** Every guide page, read once: public/docs/<slug>.md, where `doc` says the
 * title, `guide` says what the connector lists it by, and the rest is the page.
 *
 * The file names no entity: `guide.slug` is declared `identity` (see
 * content.vocab.json), so the page is its slug wherever it is read — here, and
 * in a store the day one applies it (T-34649). Which is why the refusal below
 * matters as much as the row: the slug and the filename are one fact.
 *
 * A page of the documentation that says no `guide` row at all is not a guide
 * page and is skipped: the technical page is documentation the site draws
 * (docs.ts) and not a resource the connector offers. A page that does declare
 * one is held to it, so a row that drifted from its filename still refuses. */
let guides = () =>
  filesIn(new URL('public/docs/', PLUGIN), '.md').flatMap((name) => {
    let file = `public/docs/${name}`
    let slug = name.slice(0, -3)
    let { meta, body } = front(io.readTextFileSync(new URL(file, PLUGIN)), file)
    let doc = meta.doc as Record<string, unknown> ?? {}
    let guide = meta.guide as Record<string, unknown> | undefined
    if (!guide) return []
    contentIdentity(meta, 'guide', slug, file)
    return [{
      slug,
      title: said(doc.title, `${file} doc.title`),
      description: said(guide.description, `${file} guide.description`),
      brief: said(guide.brief, `${file} guide.brief`),
      asks: guide.asks as Parameters<typeof catalogue>[1][number]['asks'],
      body,
    }]
  })

// Read once the components page holds the reserved words (`reserving`).
let GUIDES: ReturnType<typeof guides> = []

/** Each guide page's row, by slug — what the connector lists a page by. */
let pages = () =>
  Object.fromEntries(
    GUIDES.map(({ slug, title, description, brief }) => [
      slug,
      { slug, title, description, brief },
    ]),
  )

/** Each prompt, by name: prompts/<name>.md — the row in its frontmatter and
 * the person's own message under it, slots and all. `prompt.name` is the
 * identity, the way a page's slug is, and the refusal keeps it and the
 * filename one fact. */
let prompts = () => {
  let dir = new URL('prompts/', PLUGIN)
  let out: Record<string, unknown> = {}
  for (let file of filesIn(dir, '.md')) {
    let at = `prompts/${file}`
    let name = file.slice(0, -3)
    let { meta, body } = front(io.readTextFileSync(new URL(file, dir)), at)
    let row = meta.prompt as Record<string, unknown> ?? {}
    contentIdentity(meta, 'prompt', name, at)
    out[name] = {
      name,
      title: said(row.title, `${at} prompt.title`),
      description: said(row.description, `${at} prompt.description`),
      arguments: row.arguments ?? [],
      // The message starts at its first word and ends at its last: the blank
      // line under the frontmatter and the newline the file ends with are the
      // file's punctuation, not the person's.
      body: body.replace(/^\n+/, '').replace(/\n+$/, ''),
    }
  }
  return out
}

/** The Operator's base persona, as plugins/yaks-app/persona/ holds it: each
 * file's text by name, which @yaks/persona `shipped` reads into its rows
 * (operator-persona.ts `based`). Read whole, so the check refuses a file that
 * moved, and so is every refusal of a file's shape `shipped` makes. */
let persona = () => {
  let dir = new URL('persona/', PLUGIN)
  return Object.fromEntries(
    filesIn(dir, '.md').map((n) => [
      n,
      paged(io.readTextFileSync(new URL(n, dir)), `persona/${n}`),
    ]),
  )
}

// A topic's file names under `pages` the guide pages about it: each is a line
// at its end by slug and brief, opened with the `guide` tool, so the page stays
// the one copy.
let paged = (text: string, at: string): string => {
  let { meta: { pages, ...meta }, body } = front(text, at)
  if (!Array.isArray(pages)) return text
  let lines = pages.map((slug) => {
    let page = GUIDES.find((g) => g.slug == slug)
    return page
      ? `- \`${slug}\` ${page.title}: ${page.brief}`
      : refuse(`${at} lists ${slug}: no guide page`)
  })
  return `---\n${stringify(meta)}---\n${body.trimEnd()}\n\n## Guide pages\n\n` +
    `Open one with \`guide\`.\n\n${lines.join('\n')}\n`
}

let HEAD =
  `// Generated by workers/yak/gen.ts from this plugin's documentation and prompts.
import type { Page } from './guide.ts'
import type { Said } from './prompts.ts'
import type { Toolkit } from '@yaks/esbuild/toolkit'
`

let guideContent = () =>
  [
    HEAD,
    "/** Every guide page's row, by slug. */",
    `export let PAGES: Record<string, Page> = ${
      JSON.stringify(pages(), null, 2)
    }\n`,
    `export let APP_CULTURE = ${
      JSON.stringify(GUIDES.find(({ slug }) => slug == 'culture')!.body.trim())
    }\n`,
    '/** Every prompt this door offers, by name. */',
    `export let SAYS: Record<string, Said> = ${
      JSON.stringify(prompts(), null, 2)
    }\n`,
    '/** What every app builds with: the kit, packages an app imports. */',
    `export let TOOLKIT: Toolkit = ${JSON.stringify(TOOLKIT, null, 2)}\n`,
  ].join('\n')

let body = () =>
  [
    `// Generated by gen.ts from the yaks.app plugin's persona.
`,
    "/** The Operator's base persona's files, by name. */",
    `export let PERSONA: Record<string, string> = ${
      JSON.stringify(persona(), null, 2)
    }\n`,
  ].join('\n')

/** The guide's files whole, by the path the web serves each at (preauth.ts
 * `guideText`): the map and every page that says a `guide` row. */
let guideText = () => {
  let file = (path: string) => {
    let text = io.readTextFileSync(new URL(`public${path}`, PLUGIN))
    if (!path.startsWith('/docs/')) return [path, text]
    let { meta, body } = front(text, path)
    let guide = meta.guide as Record<string, unknown> | undefined
    if (!guide || !Object.hasOwn(guide, 'asks')) return [path, text]
    // A trial must not read the answer key with the guide. Preserve the
    // document and other frontmatter for connector resource clients.
    let { asks: _, ...listed } = guide
    return [path, `---\n${stringify({ ...meta, guide: listed })}---\n${body}`]
  }
  let text = Object.fromEntries([
    file('/docs.md'),
    ...guides().map(({ slug }) => file(`/docs/${slug}.md`)),
  ])
  return `// Generated — do not edit. The guide's files, public/docs.md and
// public/docs/*.md, whole: gen.ts writes this wherever the Worker is built or
// tested, and it is never committed.

/** The guide's files, by the path the web serves each at. */
export let TEXT: Record<string, string> = ${JSON.stringify(text, null, 2)}
`
}

// A committed page as deno fmt would leave it, so a regeneration that changed
// nothing writes nothing. It formats through stdin from inside the project,
// where it resolves this repo's config, and so never writes a file into the
// tree another process may be reading.
let formatted = async (text: string, ext: string) => {
  let child = spawnCommand('deno', {
    args: ['fmt', '-q', `--ext=${ext}`, '-'],
    cwd: HERE,
    stdin: 'piped',
    stdout: 'piped',
    stderr: 'piped',
  }).spawn()
  let writer = child.stdin.getWriter()
  await writer.write(new TextEncoder().encode(text))
  await writer.close()
  let p = await child.output()
  if (!p.success) {
    refuse(`deno fmt failed: ${new TextDecoder().decode(p.stderr)}`)
  }
  return new TextDecoder().decode(p.stdout)
}

// ---- the plugin package (T-34666) ----------------------------------------
//
// What `plugins/yaks-app/` holds a copy of, by path under the plugin root. A
// plugin is unpacked onto somebody else's disk and read there, so the guide
// travels as files: one skill per page, whose frontmatter is the page's own
// row and whose body is the page, a long one in a file for each section
// (skill-files.ts). The icons travel for the same reason — the
// manifest's `logo` and `composerIcon` must point at real files inside the
// package — and they are the connector's own, so the plugin cannot come to
// wear a different face than the connect page hands out.
//
// Everything else under the plugin root (.codex-plugin/plugin.json, .mcp.json,
// persona/) is written by hand: it is the package's own words and address,
// and the persona its Operator wears, not a projection of anything.
let OWNED = ['skills', 'assets']

let bytes = new TextEncoder()

// The skills as they will be committed. deno fmt formats markdown and its
// frontmatter, and this repo's config is the last word on a quote, so the
// package is compared with what fmt would leave behind rather than what this
// file happened to emit. One subprocess for the whole tree; the temp directory
// lives inside the project, where the fmt subprocess resolves this repo's
// config.
let formattedMd = async (held: Record<string, string>) => {
  let tmp = new URL('../../plugins/.gen/', HERE)
  await io.remove(tmp, { recursive: true }).catch(() => {})
  for (let [path, text] of Object.entries(held)) {
    let to = new URL(path, tmp)
    await io.mkdir(new URL('.', to), { recursive: true })
    await io.writeTextFile(to, text)
  }
  let p = await spawnCommand('deno', {
    args: ['fmt', '-q', `--ignore=!${fileURLToPath(tmp)}`, fileURLToPath(tmp)],
  }).output()
  if (!p.success) {
    refuse(`deno fmt failed: ${new TextDecoder().decode(p.stderr)}`)
  }
  let out: Record<string, string> = {}
  for (let path of Object.keys(held)) {
    out[path] = await io.readTextFile(new URL(path, tmp))
  }
  await io.remove(tmp, { recursive: true })
  return out
}

let packaged = async (): Promise<Record<string, Uint8Array>> => {
  let md = Object.fromEntries(
    Object.entries(skillFiles(GUIDES)).map(([path, text]) => [
      `skills/${path}`,
      text,
    ]),
  )
  let out: Record<string, Uint8Array> = {
    'assets/logo.png': io.readFileSync(
      new URL('../../packages/site/static/connector-512.png', HERE),
    ),
    'assets/icon.png': io.readFileSync(new URL('public/yaks-app.png', HERE)),
  }
  for (let [path, text] of Object.entries(await formattedMd(md))) {
    out[path] = bytes.encode(text)
  }
  return out
}

// Every file under a directory, by path relative to it: absent is empty, so
// a package that was never generated reads as one that has changed.
let under = (dir: URL, at = ''): string[] => {
  let held: io.DirEntry[] = []
  try {
    held = [...io.readDirSync(dir)]
  } catch {
    return []
  }
  return held.flatMap((e) =>
    e.isDirectory
      ? under(new URL(`${e.name}/`, dir), `${at}${e.name}/`)
      : [`${at}${e.name}`]
  )
}

let same = (a: Uint8Array, b: Uint8Array) =>
  a.length == b.length && a.every((x, i) => x == b[i])

// The package is a directory, so the comparison is the whole tree: a guide
// page that went away has to take its skill with it, and a set that still
// matches path for path can still differ byte for byte.
let stale = (files: Record<string, Uint8Array>) => {
  let held = OWNED.flatMap((d) => under(new URL(`${d}/`, PLUGIN), `${d}/`))
  if (held.sort().join('\n') != Object.keys(files).sort().join('\n')) {
    return true
  }
  return Object.entries(files).some(([path, want]) =>
    !same(want, io.readFileSync(new URL(path, PLUGIN)))
  )
}

// Written by replacing what gen.ts owns, so a removal is carried out rather
// than left behind. Nothing outside OWNED is touched.
let pack = (files: Record<string, Uint8Array>) => {
  for (let d of OWNED) {
    try {
      io.removeSync(new URL(`${d}/`, PLUGIN), { recursive: true })
    } catch {
      // never generated, or already gone
    }
  }
  for (let [path, held] of Object.entries(files)) {
    let to = new URL(path, PLUGIN)
    io.mkdirSync(new URL('.', to), { recursive: true })
    io.writeFileSync(to, held)
  }
}

/** Write `text` to `at` unless it already holds it, so a build that changed
 * nothing leaves every file, and its time, as it was. Answers whether it
 * wrote. */
let put = async (at: URL, text: string) => {
  if (await io.readTextFile(at).catch(() => undefined) == text) return false
  await io.writeTextFile(at, text)
  return true
}

/** A committed file this run rewrote, printed by its path in the repository
 * for the pre-commit hook to stage. */
let rewrote = (at: URL) =>
  console.log(fileURLToPath(at).slice(fileURLToPath(root).length))

// ---- the modules the Worker imports ---------------------------------------
//
// Workspace manifests are the export authority. Reading them here keeps the
// runtime free of filesystem discovery and every generated import literal.
let root = new URL('../../', HERE)
let manifests: Manifest[] = members(fileURLToPath(root)).map((path) =>
  JSON.parse(io.readTextFileSync(new URL(`${path}/package.json`, root)))
)
let local = Object.fromEntries(
  Object.entries(domains).flatMap(([plugin, facets]) =>
    Object.entries(facets).map(([facet, path]) => [`${plugin}/${facet}`, path])
  ),
)
// A Worker domain's facets stand beside its package's own exports.
for (let [name, facets] of Object.entries(domains)) {
  let exports = Object.fromEntries(
    Object.entries(facets).map(([facet, path]) => [`./${facet}`, path]),
  )
  let at = manifests.find((m) => m.name == name)
  if (!at) manifests.push({ name, exports })
  else at.exports = { ...at.exports as Record<string, string>, ...exports }
}
// A space's stack has a loader of its own (OPERATED).
let { space, ...stores } = worker.stacks
let stacks = [...Object.values(stores), staffedConfig]
let transport = [
  ...Object.values(posts),
  phoneConfig,
  payments,
  sandboxPayments,
  mailDomains,
]
let loaded = [
  ...new Set([
    ...imports([...stacks, connector, ...transport], manifests),
    ...vocabs(manifests),
  ]),
]
await put(WORDS, words(loaded, local))
let { vocabFacets } = await import('./vocab-load.ts')
await put(
  LOAD,
  loader(
    loaded,
    local,
    [{
      name: 'providerFacets',
      type: 'ProviderFacet',
      using: ['ProviderFacet', '@yaks/model'],
      specifiers: [
        ...new Set([
          ...named(providing, manifests, 'provider'),
          ...named(serving, manifests, 'provider'),
        ]),
      ].sort(),
      says:
        'The providers config.ts `providing` and `serving` name, by plugin.',
    }, {
      name: 'lenderFacets',
      type: "Facets['graph']",
      using: ['Facets', '@yaks/host'],
      specifiers: named(embedding, manifests, 'graph'),
      says: 'The graph facets config.ts `embedding` names, by plugin.',
    }],
    './vocab-load.ts',
  ),
)
// The gateway invokes store tools and borrows transport providers. The stores
// run their graph effects in their own Workers.
await put(
  GATEWAY,
  loader([
    ...imports([...stacks, connector], manifests, ['tools']),
    ...imports(transport, manifests, ['graph']),
  ], local),
)
// A space's store answers its plugins' routes too.
let ROUTED: FacetName[] = [...STORE, 'routes']
// The Operator's store loads only its own config's facets (operator-store.ts),
// not load.ts's every vocabulary: a chat page's first visit wakes it.
await put(OPERATED, loader(imports([space], manifests, ROUTED), local))
// The Operator's fixture loads the same from its own config alone, what the
// Worker lends left out (@yaks/operator/testing).
await put(FIXTURE, loader(imports([stack()], manifests, ROUTED)))
await put(
  WORKER,
  written(
    worker,
    Object.fromEntries(
      Object.entries(domains).flatMap(([plugin, facets]) =>
        'worker' in facets ? [[plugin, facets.worker]] : []
      ),
    ),
  ),
)
// What every app builds with (@yaks/esbuild/toolkit): the packages a page
// compiles against, read from their manifests, and the kit's parts from the
// modules that export them.
let TOOLKIT: toolkit.Toolkit = toolkit.declared(manifests, {
  ui: io.readTextFileSync(new URL('packages/ui/parts.ts', root)),
  ux: io.readTextFileSync(new URL('packages/ux/mod.ts', root)),
})
GUIDES = guides()
await put(TARGET, body())
let recall = JSON.stringify(
  catalogue(
    TOOLKIT,
    GUIDES,
    io.readTextFileSync(new URL('public/docs.md', PLUGIN)),
    connector,
    worker.stacks,
    vocabFacets,
  ),
  null,
  2,
)
await put(GUIDE_CONTENT, guideContent())
await put(RECALL_JSON, recall + '\n')

if (!system.args.includes('--modules')) {
  // ---- the home app's pages ----------------------------------------------
  //
  // yaks.app's own pages are the files of the home app (site/mod.ts), drawn
  // from @yaks/site and kept in apps/home beside its copy.json, which
  // `yak admin push` releases.
  let site = await import('./site/mod.ts')
  for (let [name, text] of Object.entries(site.drawn())) {
    let at = new URL(name, site.HOME)
    if (await put(at, await formatted(text, 'html'))) rewrote(at)
  }

  // The home app, the blog app and the renderer share the same row declarations.
  let blog = JSON.parse(
    io.readTextFileSync(
      new URL('../../packages/blog/vocab.json', import.meta.url),
    ),
  )
  // The blog app is `local`: a copy installed beside another blog keeps its
  // posts in its own store, where its publisher reads them.
  for (
    let [app, words] of [
      [site.HOME, { $defs: blog.$defs }],
      [new URL('../../apps/blog/', import.meta.url), {
        local: true,
        $defs: blog.$defs,
      }],
    ] as const
  ) {
    let at = new URL('vocab.json', app)
    if (await put(at, await formatted(JSON.stringify(words), 'json'))) {
      rewrote(at)
    }
  }

  // ---- the reserved words -------------------------------------------------
  //
  // The components page prints every word a manifest may not declare, under
  // RESERVED. The list is the code's (vocab.ts `reserved`), read once
  // vocab-load.ts is current, since it names the vocab facets reserved() reads.
  let RESERVED = 'The complete list of reserved names:\n\n'
  let COMPONENTS = new URL('public/docs/components.md', PLUGIN)

  /** The words, four spaces in, wrapped to `width`. */
  let listed = (words: string[], width = 76) =>
    words.reduce((lines, w) => {
      let last = lines.at(-1)
      if (last && last.length + 1 + w.length <= width) {
        lines[lines.length - 1] = `${last} ${w}`
      } else lines.push(`    ${w}`)
      return lines
    }, [] as string[]).map((l) => `${l}\n`).join('')

  /** The page with its indented block under RESERVED replaced by `words`. */
  let reserving = (page: string, words: string[]) => {
    let at = page.indexOf(RESERVED)
    if (at < 0) return refuse(`public/docs/components.md has no "${RESERVED}"`)
    let from = at + RESERVED.length
    let block = page.slice(from).match(/^(?: {4}.*\n)*/)![0]
    return page.slice(0, from) + listed(words) + page.slice(from + block.length)
  }

  let { reserved } = await import('./vocab.ts')
  let page = reserving(io.readTextFileSync(COMPONENTS), reserved())
  if (await put(COMPONENTS, page)) rewrote(COMPONENTS)

  // ---- the toolkit --------------------------------------------------------
  //
  // The toolkit page lists every part, package and guide page under LISTED,
  // as @yaks/esbuild/toolkit `listed` says them, so it is the code's list.
  let LISTED =
    "<!-- Everything below is the packages' and pages' own words, written by gen.ts. -->\n"
  let TOOLKIT_PAGE = new URL('public/docs/toolkit.md', PLUGIN)
  let kitPage = io.readTextFileSync(TOOLKIT_PAGE)
  let cut = kitPage.indexOf(LISTED)
  if (cut < 0) refuse(`public/docs/toolkit.md has no "${LISTED.trim()}"`)
  let features = GUIDES.filter(({ slug }) => slug != 'toolkit')
  let toolkitPage = await formatted(
    kitPage.slice(0, cut + LISTED.length) + '\n' +
      toolkit.listed(
        TOOLKIT,
        features,
        (slug) => `https://yaks.app/docs/${slug}.md`,
      ),
    'md',
  )
  if (await put(TOOLKIT_PAGE, toolkitPage)) rewrote(TOOLKIT_PAGE)

  // ---- the plugin package -------------------------------------------------
  GUIDES = guides()
  await put(GUIDE_CONTENT, guideContent())
  let files = await packaged()
  if (stale(files)) {
    pack(files)
    for (let d of OWNED) rewrote(new URL(`${d}/`, PLUGIN))
  }
}

// Last, once every committed page above is what it will be.
await put(GUIDE_TEXT, guideText())
