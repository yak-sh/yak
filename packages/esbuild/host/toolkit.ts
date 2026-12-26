/**
 * What a yaks app builds with: the kit's parts, every `@yaks` package an app
 * names as a `"platform"` dependency, and the platform's features, which are
 * the guide's pages. An agent building an app sees this at every step, not
 * only in the starter `app_new` stages.
 *
 * Nothing here is written by hand. {@link declared} reads the packages' own
 * manifests and the kit's export lists where the Worker is built
 * (workers/yak/gen.ts), so the list changes when the code does. The rest are
 * pure readings of it: the guide page that lists every package
 * ({@link listed}), the block in the connector's instructions
 * ({@link brief}), and the note an `app_preview` or `app_deploy` answer adds
 * when an app draws its own controls without the kit ({@link handRolled}).
 *
 * ```ts
 * import { declared, handRolled } from '@yaks/esbuild/toolkit'
 *
 * let kit = declared(
 *   [{ name: '@yaks/ui', description: 'UI parts. More words.', runs: { '.': ['browser'] } }],
 *   { ui: 'export { Button } from "./Button.ts"', ux: 'export { Fields } from "./Fields.ts"' },
 * )
 * handRolled({ 'index.html': '<button>Add</button>' }, kit)
 * // 'index.html draws buttons of its own, without the kit. Draw them with @yaks/ui's Button …'
 * ```
 * @module
 */

/** An app's toolkit: the kit's parts and the packages an app imports. */
export type Toolkit = {
  /** @yaks/ui's parts, by the name a page imports them under. */
  ui: string[]
  /** @yaks/ux's components and hooks: what a screen does. */
  ux: string[]
  /** Every @yaks package an app names as a "platform" dependency, with the
   * first sentence of what it says it is. */
  packages: { name: string; says: string; asks?: readonly string[] }[]
  /** Recall requests by the exact exported name, not shown in the guide. */
  partAsks?: Record<string, string[]>
}

/** A guide page, as the guide tool lists it. */
export type Feature = { slug: string; brief: string }

/** What a package's manifest says that this reads. */
export type Manifest = {
  name?: string
  description?: string
  runs?: Record<string, string[]>
  asks?: readonly string[]
}

// A page compiled by app_deploy reaches the packages with exports that run in
// a browser (bin/compiler-packages.ts); the rest serve the platform itself.
let browser = (m: Manifest) =>
  Object.values(m.runs ?? {}).some((r) => r.includes('browser'))

/** The first sentence of a description. */
export let sentence = (text: string): string =>
  text.trim().match(/^.*?[.!?](?=\s|$)/s)?.[0].replace(/\s+/g, ' ') ??
    text.trim()

/** The value names a module's source exports, types left out. */
export let exported = (source: string): string[] => [
  ...new Set([
    ...[...source.matchAll(/export\s*\{([^}]*)\}/g)].flatMap(([, names]) =>
      names.split(',').flatMap((n) => {
        let one = n.replace(/\/\/.*$/gm, '').trim()
        if (!one || one.startsWith('type ')) return []
        return [one.split(/\s+as\s+/).at(-1)!.trim()]
      })
    ),
    ...[...source.matchAll(
      /export\s+(?:async\s+)?(?:let|const|function\*?|class)\s+([\w$]+)/g,
    )].map(([, name]) => name),
  ]),
]

// A part is a component (Button) or a hook (useRows); a constant (TAKE) and a
// helper (drag) are module detail.
let part = (name: string) => /^[A-Z][a-z]|^use[A-Z]/.test(name)

// The export list determines which parts exist. A comment only supplies asks
// for a name that exports; deleting an export cannot leave a phantom part.
let asksIn = (source: string, names: string[], pkg: string) => {
  let asks: Record<string, string[]> = {}
  for (
    let [, name, said] of source.matchAll(
      /^\s*\/\/ @ask (\w+) ("[^\n]+")\s*$/gm,
    )
  ) {
    if (names.includes(name)) {
      ;(asks[`${pkg}/${name}`] ??= []).push(JSON.parse(said))
    }
  }
  return asks
}

/** The toolkit, from every workspace package's manifest and the source of
 * the modules the kit's parts are exported from. */
export let declared = (
  manifests: Manifest[],
  kit: { ui: string; ux: string },
): Toolkit => {
  let ui = exported(kit.ui).filter(part).sort()
  let ux = exported(kit.ux).filter(part).sort()
  let partAsks = {
    ...asksIn(kit.ui, ui, '@yaks/ui'),
    ...asksIn(kit.ux, ux, '@yaks/ux'),
  }
  return {
    ui,
    ux,
    packages: manifests
      .filter((m) => m.name?.startsWith('@yaks/') && browser(m))
      .map((m) => ({
        name: m.name!,
        says: sentence(m.description ?? ''),
        ...m.asks ? { asks: m.asks } : {},
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    ...Object.keys(partAsks).length ? { partAsks } : {},
  }
}

let and = (words: string[]) =>
  words.length < 2
    ? words.join('')
    : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`

/** The guide page's list: the kit's parts, each package and what it is, and
 * each feature with its page. `at` is a page's address. */
export let listed = (
  t: Toolkit,
  features: Feature[],
  at: (slug: string) => string,
): string =>
  [
    '## The kit',
    '',
    `- **@yaks/ui**, how a screen looks: ${t.ui.join(', ')}.`,
    `- **@yaks/ux**, what a screen does: ${t.ux.join(', ')}.`,
    '',
    '## Packages',
    '',
    ...t.packages.map((p) => `- **${p.name}**: ${p.says}`),
    '',
    '## The platform',
    '',
    ...features.map((f) => `- [${f.slug}](${at(f.slug)}): ${f.brief}`),
    '',
  ].join('\n')

/** The connector's instructions' block: what every app has, whatever its
 * starter, compact enough to read at every turn. */
export let brief = (t: Toolkit, features: Feature[]): string =>
  `What every yaks app builds with, whichever starter it began from or none
(guide with page toolkit says each in a line):
- The kit, in any build: name "@yaks/ui": "platform" and "@yaks/ux":
  "platform" in package.json (guide with page kits). @yaks/ui parts:
  ${t.ui.join(', ')}. @yaks/ux: ${t.ux.join(', ')}.
- Packages, each a "platform" dependency: ${
    t.packages.map((p) => p.name).join(', ')
  }.
- The platform, a guide page each, read before designing any of it:
${features.map((f) => `  ${f.slug}: ${f.brief}`).join('\n')}`

// The parts nearly every app draws, named where a sentence has room for a few.
let COMMON = [
  'AppShell',
  'Button',
  'Card',
  'Form',
  'Modal',
  'Menu',
  'Tabs',
  'Table',
  'Rows',
  'Empty',
  'Notice',
]

// What a page of an app's own draws from, named where a blank app is told how
// its files start: the parts a ledger, a list or a form is drawn with.
let STARTS = {
  ui: [
    'AppShell',
    'Button',
    'Card',
    'Form',
    'Modal',
    'Select',
    'Rows',
    'Empty',
  ],
  ux: ['Fields', 'Submit', 'Answer', 'useAnswered'],
}

/** What `app_new` says of an app it staged without the kit: that blank means
 * no files, not no kit, and what the files written into it start from. */
export let withoutKit = (t: Toolkit): string =>
  `It has no UI kit until its package.json names it: "@yaks/ui": "platform" and "@yaks/ux": "platform" give any build the kit's parts (${
    and([...COMMON.filter((p) => t.ui.includes(p)), 'the rest'])
  }) in the app's own theme, and every @yaks package is a "platform" dependency the same way (guide with pages kits and toolkit).
Blank means no files are staged, not no kit. The files you write start from the kit like any yaks app: package.json names "@yaks/ui": "platform" and "@yaks/ux": "platform"; index.html holds <div id="app"> and loads main.tsx; main.tsx calls \`await wearStock()\` (from @yaks/ui/stock) and draws the app from @yaks/ui parts (${
    STARTS.ui.filter((p) => t.ui.includes(p)).join(', ')
  }) and @yaks/ux (${
    STARTS.ux.filter((p) => t.ux.includes(p)).join(', ')
  }), its own look set in theme.css (guide with page kits).`

// The controls a page draws for itself, each with the parts that draw it.
let CONTROLS: [RegExp, string, string[]][] = [
  [/<button\b/i, 'buttons', ['Button', 'IconButton']],
  [/<dialog\b|role=["']dialog["']/i, 'a dialog', ['Modal', 'Layer']],
  [/<select\b/i, 'a select', ['Select', 'Combobox']],
  [/role=["']tab(?:list)?["']/i, 'tabs', ['Tabs', 'TabSet']],
  [/<form\b/i, 'a form', ['Form', 'Fields', 'Submit']],
  [/<input\b[^>]*type=["']checkbox["']/i, 'checkboxes', ['Check']],
  [/<table\b/i, 'a table', ['Table']],
]

let source = /\.(html?|[cm]?[jt]sx?)$/
// Vendored and built folders hold other people's code, or the app's own
// compiled, which its sources already say.
let vendored = /(^|\/)(node_modules|dist|build|pkg|_built)\//
let comments = /\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->|(^|[^:\\'"])\/\/.*$/gm
let kitted = /['"]@yaks\/ui(?:\/[\w-]+)?['"]/

/** A line naming the kit parts that would replace the controls an app's
 * pages draw for themselves, or nothing when every page that draws one asks
 * for the kit. `files` is the app's text by path. */
export let handRolled = (
  files: Record<string, string>,
  t: Toolkit,
): string | undefined => {
  let has = new Set([...t.ui, ...t.ux])
  let found = Object.entries(files)
    .filter(([path]) => scanned(path))
    .map(([path, text]) => [path, text.replace(comments, '$1')] as const)
    .filter(([, text]) => !kitted.test(text))
    .flatMap(([path, text]) => {
      let drawn = CONTROLS.filter(([control]) => control.test(text))
        .map(([, what, parts]) => ({
          what,
          parts: parts.filter((p) => has.has(p)),
        }))
        .filter(({ parts }) => parts.length)
      return drawn.length ? [{ path, drawn }] : []
    })
  if (!found.length) return
  let parts = [
    ...new Set(found.flatMap((f) => f.drawn.flatMap((d) => d.parts))),
  ]
  let ux = parts.filter((p) => t.ux.includes(p) && !t.ui.includes(p))
  let ui = parts.filter((p) => !ux.includes(p))
  return `${
    and(found.map((f) => `${f.path} draws ${and(f.drawn.map((d) => d.what))}`))
  } of its own, without the kit. Draw them with @yaks/ui's ${and(ui)}${
    ux.length ? `, and @yaks/ux's ${and(ux)}` : ''
  }, in the app's own theme, before deploying. Writing an app's own files, blank or not, still takes the kit: name "@yaks/ui": "platform" in package.json and import the parts in a page module (guide with page kits).`
}

/** Whether {@link handRolled} reads a file: a page source of the app's own. */
export let scanned = (path: string): boolean =>
  source.test(path) && !vendored.test(path)

/** {@link handRolled} over an app's paths, reading only those it scans. */
export let handRolledIn = async (
  paths: string[],
  read: (path: string) => Promise<string>,
  t: Toolkit,
): Promise<string | undefined> =>
  handRolled(
    Object.fromEntries(
      await Promise.all(
        paths.filter(scanned).map(async (p) => [p, await read(p)] as const),
      ),
    ),
    t,
  )
