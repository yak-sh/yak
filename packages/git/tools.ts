// The implementations behind the `tool: true` declarations in ./vocab.json,
// exported as `@yaks/git/tools`.
//
// File tools read the machine running the call. `land` takes its checkout
// explicitly as `cwd`: the CLI fills its current directory, and an MCP
// caller names its own, even when sub-agents share the connection.
//
// A landing refused for the caller's own state is an expected invocation
// failure: a moved base is returned as a divergence, which becomes a
// `CallError` carrying Git's whole account, and a worktree that is dirty,
// detached or on the base, or a revert the guard caught, is a `LandError`,
// which is one already. The tool
// runner records either as a failed call and a command line reports it as
// exit 1. An unexpected Git command failure escapes as a plain error, for the
// runner to report as the fault it is.
//
// `cites check` is a check — a tool whose verb is `check`, which is all a
// doctor is (@yaks/tools ./check.ts) — so a citation that moved is a finding
// in a report, never a refused write. It enforces nothing, on purpose: a
// document whose code moved is work somebody has to do, not a transaction to
// reject. `cites verify` is the only thing that writes the `verified` mark,
// and it takes citations by their own ids, never every one a record makes,
// which is what keeps the mark meaning "somebody read this one" rather than
// "somebody edited this" or "somebody read another".
//
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { argsOf, who } from '@yaks/graph/call'
import { Refused } from '@yaks/graph/errors'
import type { Runs } from '@yaks/graph/tools'
import { and, eq, fields, line, list, or, present, want } from '@yaks/query'
import { human, idsIn, parse, prefixOf, short } from '@yaks/id'
import { verify as entityVerify } from '@yaks/kernel'
import { once } from '@yaks/fp'
import type { Finding, Level } from '@yaks/tools'
import { CallError } from '@yaks/tools/errors'
import { checked } from '@yaks/tools/check'
import { land, type LandOps, run as git } from './land.ts'
import { editing, editingLines } from './editing.ts'
import { localFilesystem, locate, repositoryEid } from './host.ts'
import { landedOn, PATH_WATCH } from './path-watch.ts'
import {
  type Checkout,
  CITES,
  FILE,
  LINES,
  REPOSITORY,
  REVISION,
  type Status,
  status,
  SYMBOL,
  tracked,
  VERIFIED,
  within,
} from './cites.ts'

let str = (v: unknown): string => v == null ? '' : String(v)
let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined
let count = (v: unknown): number | undefined =>
  typeof v == 'number' && Number.isFinite(v) ? v : undefined

// Every citation, with the marks its state is derived from: a read names each
// component it wants, so one left out reads as never written.
let citations = async (graph: Graph): Promise<Bundle[]> =>
  await graph.read(
    and(present(CITES), want('edge'), want(VERIFIED), want(REVISION)),
  )

// Every entity the citations reach: both ends, the file a cited symbol or
// place is in, and the root each file is read in.
let reach = async (graph: Graph, cites: Bundle[]) => {
  let at = new Map<string, Bundle>()
  let add = async (eids: unknown[]) => {
    let more = [...new Set(eids.map(str))].filter((eid) => eid && !at.has(eid))
    if (!more.length) return
    for (let b of await graph.get(more)) at.set(b.entity.eid, b)
  }
  await add(cites.flatMap((b) => [comp(b, 'edge')?.from, comp(b, 'edge')?.to]))
  await add([...at.values()].map(within))
  await add([...at.values()].map((b) => comp(b, FILE)?.root))
  return at
}

// The checkout a call reads: the `cwd` its caller named (the CLI fills its
// own directory), else the directory of the process the call runs in.
let dirOf = (call: Bundle): string =>
  str(argsOf(call).cwd) || str(comp(call, 'process')?.cwd)

let cwdOf = (call: Bundle, verb: string): string => {
  let cwd = dirOf(call)
  if (!cwd) {
    throw new CallError(
      'cwd',
      `${verb} reads a checkout, and this graph runs nowhere in particular`,
    )
  }
  return String(cwd)
}

// Paths supplied to edit list are rooted at the repository, not at the
// caller's checkout directory. Refuse paths that Git would resolve outside
// that root as input errors, before asking Git to inspect other checkouts.
let inRepository = (path: string): boolean => {
  if (
    path.includes('\0') || path.startsWith('/') || path.startsWith('\\') ||
    /^[A-Za-z]:[\\/]/.test(path)
  ) return false
  let depth = 0
  for (let part of path.split('/')) {
    if (part == '..') {
      if (!depth) return false
      depth--
    } else if (part && part != '.') depth++
  }
  return true
}

// The checkout holding `cwd`, at its top, and the repository it is a checkout
// of on this computer's filesystem. Nothing when `cwd` is in no checkout.
let checkoutOf = async (
  graph: Graph,
  cwd: string,
): Promise<Checkout | undefined> => {
  let found = await locate(cwd)
  if (!found) return undefined
  let workspace = (await localFilesystem(graph)).entity.eid
  return { cwd: found.path, repository: repositoryEid(found.common, workspace) }
}

// The id `cites verify` takes for a citation: its handle without the `#`, which
// a shell reads as the start of a comment.
let handle = (cite: Bundle): string => short(cite.entity.eid).slice(1)

// Where a citation points, in one phrase: the file and the place in it, or the
// entity it names.
let where = (
  to: Bundle,
  file: Bundle | undefined,
  id: (b: Bundle) => string,
): string => {
  let path = str(comp(file, FILE)?.path)
  if (!path) return id(to)
  let name = str(comp(to, SYMBOL)?.name)
  if (name) return `${path}:${name}`
  let start = count(comp(to, LINES)?.start)
  if (start == null) return path
  return `${path}:${start}-${count(comp(to, LINES)?.end) ?? start}`
}

// The record a citation is made by, in one phrase: a file by its path beside
// its id, so a guide page reads as the page it is.
let maker = (from: Bundle, id: (b: Bundle) => string): string => {
  let path = str(comp(from, FILE)?.path)
  return path ? `${path} (${id(from)})` : id(from)
}

// Every file these commits changed, as Git spells it.
let changedBy = async (cwd: string, shas: string[]): Promise<string[]> => {
  if (!shas.length) return []
  let shown = await git(
    ['show', '--name-only', '--no-renames', '--format=', '-z', ...shas, '--'],
    cwd,
  )
  return [...new Set(shown.out.split('\0').filter(Boolean))]
}

// What a landing writes on each watch of the paths it changed (./path-watch.ts).
let watching = async (
  graph: Graph,
  cwd: string,
  shas: string[],
  landed: string,
): Promise<Bundle[]> => {
  if (!shas.length || !graph.vocab.comp(PATH_WATCH)) return []
  let checkout = await checkoutOf(graph, cwd)
  if (!checkout) return []
  let paths = await changedBy(checkout.cwd, shas)
  let at = new Date().toISOString()
  return await landedOn(graph, checkout.repository, paths, landed, at)
}

// Who else has unlanded edits at `paths`, a line each, asked from `cwd`.
let editorsAt = async (
  graph: Graph,
  cwd: string,
  paths: string[],
  report?: LandOps['report'],
): Promise<string[]> => {
  let found = await locate(cwd)
  if (!found) return []
  let workspace = (await localFilesystem(graph)).entity.eid
  let repository = repositoryEid(found.common, workspace)
  return editingLines(
    graph,
    await editing(graph, git, { ...found, repository }, paths, report),
  )
}

// The one open task the calling session holds, which a commit naming none is
// for.
let heldBy = async (
  graph: Graph,
  call: Bundle,
): Promise<string | undefined> => {
  let session = who(call)?.via
  if (!session || !['task', 'claim'].every((c) => graph.vocab.comp(c))) return
  let held = await graph.read(
    line`.task&.claim.session=${session}&!completed&!cancelled .limit=2 .fields=entity.eid`,
  )
  return held.length == 1 ? held[0].entity.eid : undefined
}

// The citations a landing moved: each one, of a file of this checkout's
// repository, whose cited place a landed commit touched, read the way
// `cites check` reads it. Only files the landed commits changed are asked
// about, so a landing that touches nothing cited asks Git one question.
let movedBy = async (
  graph: Graph,
  cwd: string,
  shas: string[],
): Promise<string[]> => {
  if (!shas.length || !graph.vocab.comp(CITES)) return []
  let checkout = await checkoutOf(graph, cwd)
  if (!checkout) return []
  let paths = await changedBy(checkout.cwd, shas)
  if (!paths.length || !graph.vocab.comp(FILE)) return []
  let kinds = [
    { comp: LINES, ref: 'lines.file', fields: [LINES] },
    {
      comp: SYMBOL,
      ref: 'symbol.module',
      fields: ['symbol.module', 'symbol.name'],
    },
  ].filter((place) => graph.vocab.comp(place.comp))
  let placeFields = kinds.flatMap((place) => place.fields)
  let files = await graph.read(and(
    eq('file.root', checkout.repository),
    eq('file.path', list(...paths)),
    fields(FILE, ...placeFields),
  ))
  if (!files.length) return []
  let [root] = await graph.get([checkout.repository], [REPOSITORY])
  if (!root?.[REPOSITORY]) return []

  let fileIds = files.map((b) => b.entity.eid)
  let ids = list(...fileIds)
  let places = kinds.length
    ? await graph.read(and(
      or(...kinds.map((place) => eq(place.ref, ids))),
      fields(...placeFields),
    ))
    : []
  let at = new Map(
    [root, ...places, ...files].map((b) => [b.entity.eid, b]),
  )
  let cites = await graph.read(and(
    present(CITES),
    eq(
      'edge.to',
      list(...fileIds, ...places.map((b) => b.entity.eid)),
    ),
    fields('edge.from', 'edge.to', VERIFIED, REVISION),
  ))
  let makers = [...new Set(cites.map((b) => str(comp(b, 'edge')?.from)))]
    .filter(Boolean)
  if (!makers.length) return []
  let byId = new Map(
    (await graph.get(makers, [FILE])).map((b) => [b.entity.eid, b]),
  )
  let id = human(graph.vocab)
  let said: string[] = []
  for (let cite of cites) {
    let edge = comp(cite, 'edge')
    let from = byId.get(str(edge?.from))
    let to = at.get(str(edge?.to))
    let file = to && tracked(to, (eid) => at.get(eid))
    if (!from || !to || !file) continue
    let got = await status(cite, to, { checkout, vocab: graph.vocab }, file)
    if (got.state != 'moved') continue
    let by = (got.changes ?? []).filter((c) =>
      shas.some((s) => s.startsWith(c))
    )
    if (!by.length) continue
    said.push(
      `- ${handle(cite)}: ${maker(from, id)} cites ${
        where(to, file, id)
      } — moved by ${by.join(', ')}`,
    )
  }
  return said
}

// How a state reads in a report. A citation that moved is a measured fact, so
// it fails; one nobody has checked, or one nothing could establish an answer
// for, is a warning — the check could not vouch either way.
let verdict = (
  got: Exclude<Status, { state: 'current' }>,
): [Level, string] =>
  got.state == 'moved'
    ? [
      'fail',
      got.changes?.length
        ? `moved by ${got.changes.join(', ')}`
        : 'cited content changed',
    ]
    : got.state == 'unverified'
    ? ['warn', 'never checked']
    : ['warn', `no answer: ${got.why}`]

/** Landing with Git supplied at the effect boundary. Each commit that landed
 * is recorded as `commit{target, message}`, its eid the sha, created through
 * the caller's session; its target is the task its first line names, or the
 * one open task that session holds.
 *
 * Once it has landed, the answer names every citation the landed commits
 * moved: the document that cites the code, the place, and the commits. The
 * agent that changed the code reads it in the same answer and updates the
 * document; `cites check` keeps reading it as moved until someone verifies
 * it. Last it names each other session with unlanded edits to the files that
 * landed (./editing.ts). Neither writes or refuses anything. What watches a
 * path that landed is told (./path-watch.ts). A failure reading any of them
 * goes to `report` without touching the landing. */
export let landing = (
  run: typeof land,
  report?: LandOps['report'],
  host?: Pick<LandOps, 'observe'>,
) =>
async (call: Bundle, graph?: Graph): Promise<Bundle[]> => {
  let args = argsOf(call)
  let cwd = str(args.cwd)
  // Git's output, exactly as Git wrote it, collected in the order it
  // arrived: what the caller reads is Git's own account, not a summary of
  // it.
  let said: string[] = []
  let outcome = await run({
    cwd,
    ...typeof args.branch === 'string' ? { branch: args.branch } : {},
    allow: str(args['allow-revert']).split(',').filter(Boolean),
    ...typeof args['expect-head'] === 'string'
      ? { expectHead: args['expect-head'] }
      : {},
    ...args['strict-push'] === true ? { strictPush: true } : {},
    report,
    observe: host?.observe,
    write: (text) => {
      let line = text.trimEnd()
      if (line) said.push(line)
    },
  })
  if (!('landed' in outcome)) {
    throw new CallError('diverged', said.join('\n'))
  }
  // A graph without commit vocabulary records nothing.
  let landed = graph?.vocab.comp('commit') ? outcome.commits : []
  // The task a commit's first line names (T-12), as the graph addresses it.
  let series = landed.length ? prefixOf(graph!.vocab)('task') : ''
  let named = landed.map((c) =>
    idsIn(c.message.split('\n')[0]).find((id) => parse(id)?.prefix == series)
  )
  let ids = [...new Set(named.filter((id): id is string => !!id))]
  let at = ids.length ? await graph!.address(ids) : new Map<string, string>()
  // Work done elsewhere and pushed is not the calling session's.
  let own =
    graph && !args.branch && landed.some((_, i) => !at.get(named[i] ?? ''))
      ? await heldBy(graph, call).catch((error) => {
        report?.(error, { tags: { step: 'held task' } })
        return undefined
      })
      : undefined
  let shas = outcome.commits.map((c) => c.sha)
  let moved = graph
    ? await movedBy(graph, outcome.root, shas)
      .catch(
        (error) => (report?.(error, { tags: { step: 'cites' } }), []),
      )
    : []
  let others = graph?.vocab.comp('claim')
    ? await changedBy(outcome.root, shas)
      .then((paths) => editorsAt(graph, cwd, paths, report))
      .catch(
        (error) => (report?.(error, { tags: { step: 'editing' } }), []),
      )
    : []
  let marks = graph
    ? await watching(graph, outcome.root, shas, outcome.landed).catch(
      (error) => (report?.(error, { tags: { step: 'path watch' } }), []),
    )
    : []
  let beside = others.length
    ? ['Also changing files this landed, not landed yet:', ...others]
    : []
  let stale = moved.length
    ? [
      'This landing changed code these citations point at. Read each ' +
      'against its document, fix and land what is now wrong, then run ' +
      '`cites_verify` naming only the citations you read:',
      ...moved,
    ]
    : []
  return [
    {
      entity: { eid: '$landed' },
      content: {
        body: [...said, `landed ${outcome.landed}`, ...stale, ...beside].join(
          '\n',
        ),
      },
      output: { source: call.entity.eid },
    },
    ...landed.map((c, i) => {
      let target = at.get(named[i] ?? '') ?? own
      return {
        entity: { eid: c.sha },
        commit: { message: c.message, ...target ? { target } : {} },
      }
    }),
    ...marks,
  ]
}

/** The implementations of the tools ./vocab.json declares. The host's
 * `report` hears a failure land catches and carries on past. */
export let runs = (
  host?: { report?: LandOps['report']; observed?: LandOps['observe'] },
): Runs => ({
  land: landing(land, host?.report, { observe: host?.observed }),

  edit_list: async (call, graph): Promise<Bundle[]> => {
    let paths = [argsOf(call).paths ?? []].flat().map(str).filter(Boolean)
    if (!paths.length) throw new CallError('paths', 'Name a file or directory.')
    if (paths.some((path) => !inRepository(path))) {
      throw new CallError(
        'paths',
        'Name paths relative to the repository root that stay inside it.',
      )
    }
    let cwd = cwdOf(call, 'edit list')
    if (!await locate(cwd)) {
      throw new CallError('cwd', `${cwd} is in no checkout`)
    }
    let said = await editorsAt(graph, cwd, paths, host?.report)
    return [{
      entity: { eid: '$edits' },
      content: {
        body: said.join('\n') || 'No other session has unlanded edits there.',
      },
      output: { source: call.entity.eid },
    }]
  },

  cites_check: async (call, graph): Promise<Bundle[]> => {
    let args = argsOf(call)
    let cwd = dirOf(call) || undefined
    let id = human(graph.vocab)
    let of = str(args.of)
    let scope = of || undefined
    let path = str(args.path)
    let cites = await citations(graph)
    let at = await reach(graph, cites)
    // The checkout the call was made in: asked once, and only when a citation
    // of a file needs it.
    let ours = once(async () => cwd ? await checkoutOf(graph, cwd) : undefined)
    // The path names a file of this checkout's repository, when there is one.
    let named = async (file: Bundle | undefined) => {
      if (str(comp(file, FILE)?.path) != path) return false
      let repository = (await ours())?.repository
      return !repository || str(comp(file, FILE)?.root) == repository
    }
    let found: Finding[] = []
    let selected = 0
    for (let cite of cites) {
      let edge = comp(cite, 'edge')
      let from = at.get(str(edge?.from))
      let to = at.get(str(edge?.to))
      if (!from) continue
      // `of` names a citing record, or one citation by its own id.
      if (scope && ![from.entity.eid, cite.entity.eid].includes(scope)) continue
      if (!to) {
        if (path) continue
        selected++
        found.push({
          level: 'fail',
          text: `${handle(cite)}: ${id(from)} cites ${
            str(edge?.to)
          } — cited entity is gone`,
        })
        continue
      }
      let file = tracked(to, (eid) => at.get(eid))
      if (path && !await named(file)) continue
      selected++
      let checkout = file ? await ours() : undefined
      let got = await status(cite, to, { checkout, vocab: graph.vocab }, file)
      if (got.state == 'current') continue
      let [level, why] = verdict(got)
      found.push({
        level,
        text: `${handle(cite)}: ${id(from)} cites ${
          where(to, file, id)
        } — ${why}`,
      })
    }
    // A scope that matched no citation checked none, so it must not say they hold.
    let about = (scope || path) && !selected
      ? 'no citation was selected, so none was checked'
      : 'every citation still holds'
    return checked(call.entity.eid, about, found)
  },

  cites_verify: async (call, graph): Promise<Bundle[]> => {
    let asked = [...new Set((argsOf(call).cites ?? []) as string[])]
    if (!asked.length) {
      throw new Refused('verify needs the ids of the citations you read')
    }
    let found = (await graph.get(asked)).filter((b) => b[CITES])
    let other = asked.filter((eid) => !found.some((b) => b.entity.eid == eid))
    if (other.length) {
      throw new Refused(
        `not a citation: ${other.join(', ')}. Name each citation you read; ` +
          "`cites check <record>` lists a record's with their ids",
      )
    }
    let at = await reach(graph, found)
    let toOf = (b: Bundle) => at.get(str(comp(b, 'edge')?.to))
    // The file of a repository a citation is checked against in Git, if any.
    let gitFile = (b: Bundle) => {
      let to = toOf(b)
      return to && tracked(to, (eid) => at.get(eid))
    }
    for (let b of found) {
      let to = toOf(b)
      if (to && comp(to, SYMBOL) && !gitFile(b)) {
        throw new Refused(
          `the cited symbol ${to.entity.eid} has no file to check`,
        )
      }
    }
    let files = found.map(gitFile).filter((f): f is Bundle => !!f)
    let commit = ''
    if (files.length) {
      let cwd = cwdOf(call, 'verifying a file citation')
      let checkout = await checkoutOf(graph, cwd)
      if (!checkout) throw new CallError('cwd', `${cwd} is in no checkout`)
      let other = files.find((f) =>
        str(comp(f, FILE)?.root) != checkout.repository
      )
      if (other) {
        throw new CallError(
          'cwd',
          `${str(comp(other, FILE)?.path)} is a file of another repository ` +
            'than this checkout; verify it in a checkout of its own',
        )
      }
      let head = await git(['rev-parse', 'HEAD'], checkout.cwd)
      if (!head.ok) {
        throw new CallError(
          'head',
          head.err.trim() || 'this checkout is on no commit',
        )
      }
      commit = head.out.trim()
    }
    return found.map((b) => {
      let to = toOf(b)
      if (!to) throw new Refused(`citation ${b.entity.eid} names no entity`)
      return gitFile(b)
        ? {
          entity: { eid: b.entity.eid },
          [VERIFIED]: {},
          [REVISION]: { commit },
        }
        : entityVerify(b, to, graph.vocab)
    })
  },
})
