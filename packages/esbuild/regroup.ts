/**
 * Regroups what a split esbuild build wrote. esbuild cuts a chunk for every
 * set of doors (`import()`ed modules) that reach the same code, so a large
 * program's entry loads dozens of chunks and a door dozens more. Here the
 * chunks that are only ever loaded together become one module: the entry's
 * whole static closure, and for each door the chunks not already loaded by
 * whoever opens it.
 *
 * esbuild merges the chunks of a group. A chunk alone in its group keeps its
 * bytes but for the text of its imports, and its source map moves by as much,
 * so nothing is parsed that need not be: a bundler reading every chunk again
 * took twice the CPU of the build that made them.
 *
 * @module
 */
import { build } from 'esbuild'
import { parse } from 'es-module-lexer/js'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'

/** One replacement in a text: what stands from `at` to `end` becomes `text`. */
export type Edit = { at: number; end: number; text: string }

/** One module written. */
export type Module = {
  file: string
  bytes: number
  entry: boolean
  imports: string[]
  dynamicImports: string[]
}

let DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
let VALUES = new Uint8Array(128)
for (let i = 0; i < DIGITS.length; i++) VALUES[DIGITS.charCodeAt(i)] = i

// A source map segment's first number, and how many characters say it.
let leading = (segment: string): [value: number, length: number] => {
  let value = 0, shift = 0, i = 0, digit
  do {
    digit = VALUES[segment.charCodeAt(i++)]
    value |= (digit & 31) << shift
    shift += 5
  } while (digit & 32)
  return [value & 1 ? -(value >> 1) : value >> 1, i]
}

let vlq = (value: number) => {
  let left = value < 0 ? -value << 1 | 1 : value << 1, out = ''
  do {
    let digit = left & 31
    left >>>= 5
    out += DIGITS[left ? digit | 32 : digit]
  } while (left)
  return out
}

type Cut = { from: number; to: number; by: number }

// One generated line's segments, each column moved by the cuts before it.
// Columns are said as distances, so only a segment after a cut is rewritten.
let moved = (segments: string, cuts: Cut[]) => {
  let was = 0, now = 0, by = 0, i = 0
  return segments.split(',').map((segment) => {
    let [step, length] = leading(segment)
    was += step
    while (i < cuts.length && cuts[i].to <= was) by += cuts[i++].by
    let at = by + (i < cuts.length ? Math.min(was, cuts[i].from) : was)
    let next = at - now
    now = at
    return next == step ? segment : vlq(next) + segment.slice(length)
  }).join(',')
}

/** `code` with `edits` made, in order of where they stand. */
export let edited = (code: string, edits: Edit[]): string => {
  let out = '', from = 0
  for (let { at, end, text } of edits) {
    out += code.slice(from, at) + text
    from = end
  }
  return out + code.slice(from)
}

/** A source map's `mappings` for `code` once `edits` are made in it. No edit
 * adds or removes a line.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * // Columns 0 and 4 of `a();b()`, with two characters put before `b`.
 * assertEquals(shifted('AAAA,IAAI', 'a();b()', [{ at: 4, end: 4, text: '0,' }]), 'AAAA,MAAI')
 * ```
 */
export let shifted = (
  mappings: string,
  code: string,
  edits: Edit[],
): string => {
  let lines = mappings.split(';')
  let cuts = new Map<number, Cut[]>()
  let line = 0, start = 0, next = code.indexOf('\n')
  for (let { at, end, text } of edits) {
    while (next >= 0 && next < at) {
      line++
      start = next + 1
      next = code.indexOf('\n', start)
    }
    if (!cuts.has(line)) cuts.set(line, [])
    cuts.get(line)!.push({
      from: at - start,
      to: end - start,
      by: text.length - (end - at),
    })
  }
  for (let [at, those] of cuts) {
    if (lines[at]) lines[at] = moved(lines[at], those)
  }
  return lines.join(';')
}

/** What a module imports: `now` as it loads, `later` through `import()`. */
export type Links = { now: string[]; later: string[] }

/** The modules `entry` reaches, in groups each loaded whole or not at all.
 * The first is the entry's: what loads with it. A module a door needs and
 * whoever opens the door has already loaded doesn't tell that door's modules
 * apart. Within a group a module follows those it imports, and no two groups
 * import each other.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let links = {
 *   main: { now: ['base'], later: ['door'] },
 *   base: { now: [], later: [] },
 *   door: { now: ['base', 'shared'], later: ['inner'] },
 *   inner: { now: ['shared'], later: [] },
 *   shared: { now: [], later: [] },
 * }
 * // `inner` opens only from `door`, which has loaded `shared`.
 * assertEquals(groups(links, 'main'), [['base', 'main'], ['shared', 'door'], ['inner']])
 * ```
 */
export let groups = (
  links: Record<string, Links>,
  entry: string,
): string[][] => {
  // Every module reached, those it imports first.
  let order: string[] = [], seen = new Set<string>()
  let doors = [entry]
  let visit = (name: string) => {
    if (seen.has(name)) return
    seen.add(name)
    links[name].now.forEach(visit)
    order.push(name)
  }
  for (let door of doors) {
    let from = order.length
    visit(door)
    for (let name of order.slice(from)) {
      for (let to of links[name].later) {
        if (!doors.includes(to)) doors.push(to)
      }
    }
  }
  let at = new Map(order.map((name, i) => [name, i]))
  let words = Math.ceil(order.length / 32)
  let has = (bits: Uint32Array, i: number) => bits[i >> 5] >>> (i & 31) & 1

  // What opening each door loads, and which doors load each module.
  let holders: number[][] = order.map(() => [])
  let loads = doors.map((door, d) => {
    let bits = new Uint32Array(words)
    let walk = (name: string) => {
      let i = at.get(name)!
      if (has(bits, i)) return
      bits[i >> 5] |= 1 << (i & 31)
      holders[i].push(d)
      links[name].now.forEach(walk)
    }
    walk(door)
    return bits
  })
  // The doors that may have been opened last before each door is.
  let before = doors.map(() => new Set<number>())
  let door = new Map(doors.map((name, d) => [name, d]))
  order.forEach((name, i) => {
    for (let to of links[name].later) {
      for (let d of holders[i]) before[door.get(to)!].add(d)
    }
  })
  // What is loaded whichever way each door is reached: everything, until a
  // way is found that lacks it. Nothing is loaded before the entry.
  let loaded = doors.map((_, d) => new Uint32Array(words).fill(d ? ~0 : 0))
  for (let changed = true; changed;) {
    changed = false
    for (let d = 1; d < doors.length; d++) {
      for (let from of before[d]) {
        for (let w = 0; w < words; w++) {
          let kept = loaded[d][w] & (loads[from][w] | loaded[from][w])
          if (kept >>> 0 == loaded[d][w]) continue
          loaded[d][w] = kept
          changed = true
        }
      }
    }
  }
  let made = Map.groupBy(
    order,
    (name) => {
      let i = at.get(name)!
      return holders[i].filter((d) => !has(loaded[d], i)).join()
    },
  )
  return [...made.values()]
}

type Chunk = {
  code: string
  imports: ReturnType<typeof parse>[0]
  exports: string[]
}

let IMPORT = /^import(?:\{([^{}]*)\}from)?["']/

// The names an import of another chunk takes, each as it is exported there
// and as it is called here. esbuild links its chunks in no other form.
let taken = (statement: string): [exported: string, local: string][] => {
  let found = IMPORT.exec(statement)
  if (!found) throw new Error(`not a chunk's import: ${statement}`)
  return (found[1] ?? '').split(',').filter(Boolean).map((name) => {
    let [exported, local = exported] = name.trim().split(' as ')
    return [exported, local]
  })
}

/** Write the split build in `dir`, whose entry is the file `entry`, into
 * `output`, its chunks regrouped. The entry keeps its name and exports.
 * `begins` is a script run before anything else of the entry, and `opens` an
 * expression each `import()` evaluates first. Every chunk has its source map
 * beside it. */
export let regroup = async (
  dir: string,
  entry: string,
  output: string,
  { begins = '', opens, external = [] }: {
    begins?: string
    opens?: string
    external?: string[]
  } = {},
): Promise<Module[]> => {
  let names = (await readdir(dir)).filter((name) => name.endsWith('.js'))
  let chunks = new Map<string, Chunk>()
  await Promise.all(names.map(async (name) => {
    let code = await readFile(join(dir, name), 'utf8')
    let [imports, exports] = parse(code)
    chunks.set(name, { code, imports, exports: exports.map(({ n }) => n) })
  }))
  // The chunk an import names, if it is one.
  let chunkOf = (specifier?: string) => {
    let name = specifier?.startsWith('./') ? specifier.slice(2) : ''
    return chunks.has(name) ? name : undefined
  }
  let links = Object.fromEntries(
    names.map((name) => {
      let found: Links = { now: [], later: [] }
      for (let { d, n } of chunks.get(name)!.imports) {
        let to = d == -2 ? undefined : chunkOf(n)
        if (to) found[d < 0 ? 'now' : 'later'].push(to)
      }
      return [name, found]
    }),
  )
  let grouped = groups(links, entry)
  // A merged group is a file of its own; a chunk alone keeps its name.
  let merged = grouped.filter((group, i) => !i || group.length > 1)
  let home = new Map<string, string>()
  for (let group of merged) {
    let file = 'group-' + group.at(-1)
    for (let name of group) home.set(name, file)
  }
  // Two chunks of a group may export one name, so a merged group exports each
  // under a name of its own, where another group asks for it.
  let asked = new Map<string, Map<string, string>>()
  let count = 0
  let exported = (chunk: string, name: string) => {
    if (!home.has(chunk)) return name
    if (!asked.has(chunk)) asked.set(chunk, new Map())
    let of = asked.get(chunk)!
    if (!of.has(name)) of.set(name, '$' + (count++).toString(36))
    return of.get(name)!
  }
  let work = join(dir, 'groups')
  await Promise.all([
    mkdir(work, { recursive: true }),
    mkdir(output, { recursive: true }),
  ])
  let written: Promise<void>[] = []
  let modules: Module[] = []
  let linked = (file: string, code: string) => {
    let found = parse(code)[0].filter(({ d, n }) => d != -2 && n)
    let of = (some: typeof found) => [...new Set(some.map(({ n }) => n!))]
    modules.push({
      file,
      bytes: new TextEncoder().encode(code).byteLength,
      entry: file == entry,
      imports: of(found.filter(({ d }) => d < 0)),
      dynamicImports: of(found.filter(({ d }) => d >= 0)),
    })
  }
  for (let name of grouped.flat()) {
    let { code, imports } = chunks.get(name)!
    let edits: Edit[] = []
    // One import of each other group, where its first stood.
    let outside = new Map<string, { edit: Edit; names: string[] }>()
    for (let { d, n, s, e, ss, se } of imports) {
      if (d >= 0) {
        if (!opens) continue
        edits.push({ at: ss, end: ss, text: `(${opens},` })
        edits.push({ at: se, end: se, text: ')' })
        continue
      }
      let to = d == -2 ? undefined : chunkOf(n)
      if (!to) continue
      let file = home.get(to) ?? to
      if (file == home.get(name)) {
        edits.push({ at: s, end: e, text: join(work, to) })
        continue
      }
      let names = taken(code.slice(ss, se)).map(([from, local]) => {
        let as = exported(to, from)
        return as == local ? as : `${as} as ${local}`
      })
      let end = code[se] == ';' ? se + 1 : se
      let edit = { at: ss, end, text: '' }
      edits.push(edit)
      let one = outside.get(file)
      if (one) one.names.push(...names)
      else outside.set(file, { edit, names })
    }
    for (let [file, { edit, names }] of outside) {
      edit.text = `import${names.length ? `{${names}}from` : ''}"./${file}";`
    }
    edits.sort((a, b) => a.at - b.at)
    let to = home.has(name) ? work : output
    let made = edited(code, edits)
    if (to == output) linked(name, made)
    written.push(
      writeFile(join(to, name), made),
      readFile(join(dir, name + '.map'), 'utf8').then((text) => {
        let map = JSON.parse(text)
        return writeFile(
          join(to, name + '.map'),
          JSON.stringify({
            ...map,
            sources: map.sources.map((source: string) =>
              relative(to, resolve(dir, source))
            ),
            mappings: shifted(map.mappings, code, edits),
          }),
        )
      }),
    )
  }
  // The entry, and a merged chunk some `import()` opens, still answer at their
  // own names with their own exports.
  let opened = new Set([
    entry,
    ...grouped.flat().flatMap((n) => links[n].later),
  ])
  for (let name of opened) {
    if (!home.has(name)) continue
    let { exports } = chunks.get(name)!
    let file = home.get(name)!
    let names = exports.map((n) => `${exported(name, n)} as ${n}`)
    let code = `${
      names.length ? `export{${names}}from` : 'import'
    }"./${file}";\n`
    linked(name, code)
    written.push(writeFile(join(output, name), code))
  }
  if (begins) written.push(writeFile(join(work, 'begins.js'), begins))
  for (let [i, group] of merged.entries()) {
    let from = (name: string) => JSON.stringify(join(work, name))
    let lines = [
      ...!i && begins ? [`import${from('begins.js')}`] : [],
      ...group.map((name) => `import${from(name)}`),
      ...group.flatMap((name) => {
        let of = [...asked.get(name) ?? []].map(([n, as]) => `${n} as ${as}`)
        return of.length ? [`export{${of}}from${from(name)}`] : []
      }),
    ]
    written.push(writeFile(join(work, home.get(group[0])!), lines.join('\n')))
  }
  await Promise.all(written)
  let { outputFiles } = await build({
    // esbuild also reads './*' from here, where no chunk of a group is.
    absWorkingDir: output,
    entryPoints: merged.map((group) => join(work, home.get(group[0])!)),
    outdir: output,
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    minify: true,
    sourcemap: true,
    sourcesContent: false,
    // The first build dropped what nothing uses; a package.json above `dir`
    // says nothing of these files.
    ignoreAnnotations: true,
    // Another group is imported by './', a chunk of this one by its path.
    external: ['./*', ...external],
    write: false,
  })
  await Promise.all(outputFiles.map(async ({ path, contents, text }) => {
    await writeFile(path, contents)
    if (path.endsWith('.js')) linked(relative(output, path), text)
  }))
  await rm(work, { recursive: true })
  return modules
}
