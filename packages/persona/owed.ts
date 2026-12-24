// The persona a checkout carries, and what an agent working in one is owed of
// it.
//
// A project's common persona is the one the project `contains` whose `home` is
// that project. A sub-project's agents hear every common persona along its
// lineage (@yaks/project): their own project's first, if it has one, then each
// one above it, folded into one document ({@link common}). The persona files
// write a checkout's into the checkout a person keeps as `.tasks/AGENTS.md`
// (./files.ts), and every checkout of the same repository carries the same
// persona, whether or not that file reaches it there: an agent's own worktree
// has the repository's links to `.tasks` but not the ignored directory they
// point into.
//
// So a harness starting an agent asks {@link owed} what to give it beside the
// instruction files its provider reads. A file says the persona only when its
// text is exactly the projection the persona files write, banner and all; one
// that names the same persona but was written before the graph last moved is
// stale, and the agent reading it is still owed the persona as it stands now.
// An agent working on a sub-project in its parent's checkout, whose file says
// the parent's persona, is owed what its own project adds.
//
// Pure reads of the graph: the caller reads the files, because only it knows
// which ones its provider reads.

import { and, eq, type Input, list, present } from '@yaks/query'
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import { linkable } from '@yaks/edge'
import { DOC, TITLE } from '@yaks/doc'
import { human } from '@yaks/id'
import { safe } from '@yaks/text'
import { lineage } from '@yaks/project'
import type { Vocab } from '@yaks/vocab'
import { PERSONA } from './comp.ts'
import type { Source } from './pass.ts'
import { voice, type Worn } from './voice.ts'
import { beside, CONTAINS, fold, wear } from './worn.ts'

let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp

let str = (v: unknown): string => v == null ? '' : String(v)

let value = (eids: Eid[]): Input => eids.length == 1 ? eids[0] : list(...eids)

let eidOf = (b: Bundle): Eid => b.entity.eid

/** Each project's common persona: the one it `contains` whose home is that
 * project. A project with none is left out. */
export let commons = async (
  g: Source,
  projects: Eid[],
): Promise<Map<Eid, Bundle>> => {
  let out = new Map<Eid, Bundle>()
  let tag = linkable(g.vocab)[CONTAINS]
  if (!tag || !projects.length) return out
  let homed = await g.storage.read(
    and(present(PERSONA), eq(`${PERSONA}.home`, value(projects))),
  )
  if (!homed.length) return out
  let held = new Set(
    (await g.storage.read(
      and(
        eq('edge.from', value(projects)),
        eq('edge.to', value(homed.map(eidOf))),
        present(tag),
      ),
    )).map((b) => `${comp(b, 'edge').from}|${comp(b, 'edge').to}`),
  )
  for (let p of homed.toSorted((a, b) => eidOf(a).localeCompare(eidOf(b)))) {
    let home = str(comp(p, PERSONA).home)
    if (!out.has(home) && held.has(`${home}|${eidOf(p)}`)) out.set(home, p)
  }
  return out
}

/** The common persona an agent working on `eid` (a task, or a project) hears:
 * each common persona along its lineage, nearest first, folded into one. A
 * sub-project without one of its own hears its parent's. */
export let common = async (
  g: Source,
  eid: Eid,
): Promise<Worn | undefined> => {
  let line = (await lineage(g, eid)).map(eidOf)
  let bases = await commons(g, line)
  let wearing = wear(g.storage, g.vocab)
  let worn: Worn[] = []
  for (let p of line) {
    let base = bases.get(p)
    let w = base && await wearing(eidOf(base))
    if (w) worn.push(w)
  }
  return worn.length ? fold(worn[0], ...worn.slice(1)) : undefined
}

/** The line a persona file opens with: which persona it was generated from,
 * and where to edit it. */
export let banner = (vocab: Vocab): (persona: Bundle) => string => {
  let id = human(vocab)
  return (p) =>
    `<!-- GENERATED from ${id(p)} (${safe(str(comp(p, DOC)[TITLE]))}) — ` +
    'edit it in the graph, never here: the next sync overwrites hand edits. -->'
}

/** A persona as the file projecting it into a checkout says it: its
 * {@link banner}, then its {@link voice}. */
export let projection = (vocab: Vocab): (worn: Worn) => string => {
  let head = banner(vocab)
  let render = voice(vocab)
  return (w) => `${head(w.persona)}\n\n${render(w)}`
}

/** What an agent is owed: the persona's id, and its text. */
export type Owed = { source: string; text: string }

/** Who an agent is: a persona chosen for it, or the work it is on (a task, or
 * a project), whose lineage's common persona it hears. */
export type As = { persona?: string; work?: Eid }

// Every directory from `path` up, nearest first.
let upward = (path: string): string[] => {
  let out: string[] = []
  for (
    let d = path.replace(/\/+$/, '');
    d;
    d = d.slice(0, d.lastIndexOf('/'))
  ) {
    out.push(d)
  }
  return out
}

/** The common persona the checkout holding `path` carries: the nearest
 * directory at or above `path` that the graph knows as a worktree, then the
 * first project filed with its repository, by eid, that has one along its
 * lineage. A session started anywhere in a checkout wears this. */
export let carried = async (
  g: Graph,
  path: string,
): Promise<Worn | undefined> => {
  let needs = ['worktree', 'repo', 'project', PERSONA]
  if (!needs.every((c) => g.vocab.comp(c))) return
  let dirs = upward(path)
  if (!dirs.length) return
  let known = await g.get(
    (await g.storage.read(
      and(present('worktree'), eq('workspace.root', value(dirs))),
    )).map((b) => b.entity.eid),
  )
  let at = (b: Bundle) => str(comp(b, 'workspace').root)
  let nearest = dirs.find((d) => known.some((b) => at(b) == d))
  let repos = known.filter((b) => at(b) == nearest)
    .map((b) => str(comp(b, 'worktree').repository)).filter(Boolean)
  if (!repos.length) return
  let projects = (await g.storage.read(
    and(present('project'), eq('repo.repository', value(repos))),
  )).filter((b) => !b.archived).map(eidOf).sort()
  for (let p of projects) {
    let w = await common(g, p)
    if (w) return w
  }
}

// Who an agent is: the persona chosen for it; else the common persona of its
// work, else the one its checkout carries (`here`, which a file in that
// checkout may already say).
let resolved = async (
  g: Graph,
  path: string,
  as: As,
): Promise<{ worn?: Worn; here?: Worn }> => {
  if (as.persona) {
    let found = await g.address([as.persona])
    let worn = await wear(g.storage, g.vocab)(
      found.get(as.persona) ?? as.persona,
    )
    if (!worn) throw new Refused(`no persona called ${as.persona}`)
    return { worn }
  }
  let here = await carried(g, path)
  return { worn: (as.work && await common(g, as.work)) || here, here }
}

/**
 * The persona an agent working in the checkout at `path` wears, whole,
 * whatever its instruction files already say of it: the one `as.persona`
 * chooses, else the common persona of `as.work`'s lineage, else the one the
 * checkout carries. Nothing when none of them has one. {@link offer} reads the
 * tools it offers from it.
 *
 * ```ts ignore
 * let tools = offer(await wearing(g, '', { persona: 'N-7' }))
 * ```
 */
export let wearing = async (
  g: Graph,
  path: string,
  as: As = {},
): Promise<Worn | undefined> => (await resolved(g, path, as)).worn

/**
 * What an agent working in the checkout at `path` is owed of its persona,
 * given the text of each instruction file its provider reads there. By
 * default that is the common persona the checkout's repository carries;
 * `as.work` makes it the common persona of the work's lineage, less whatever a
 * file there already says of the checkout's. Nothing when a file already says
 * it all, when the graph knows no checkout holding `path` and no work, or when
 * nothing along the way has a common persona. `as.persona` selects a graph
 * persona instead, even when the checkout is not known to the graph.
 *
 * ```ts ignore
 * let owes = await owed(g, '/srv/runs/S-1', [agentsMd], { work: 'T-7' })
 * if (owes) args.push('--append-system-prompt', owes.text)
 * ```
 */
export let owed = async (
  g: Graph,
  path: string,
  files: string[],
  as: As = {},
): Promise<Owed | undefined> => {
  let says = (w: Worn) => files.includes(projection(g.vocab)(w))
  let { worn, here } = await resolved(g, path, as)
  if (!worn || says(worn)) return
  let w = here && says(here) ? beside(worn, here) : worn
  return { source: human(g.vocab)(w.persona), text: voice(g.vocab)(w) }
}

// Whether `worn` says everything `said` does.
let within = (worn: Worn, said: Worn): boolean => {
  let all = new Set([worn.persona, ...worn.contains].map(eidOf))
  return [said.persona, ...said.contains].every((b) => all.has(eidOf(b)))
}

/**
 * The instruction files an agent still reads when its host says its persona
 * whole, afresh on every ask ({@link wearing}): each of `files` but one that
 * is exactly the projection of the persona it wears, or of the checkout's
 * where the worn one says all of it, which would say the same twice and go
 * stale beside it.
 *
 * ```ts ignore
 * let kept = await unsaid(g, '/srv/runs/S-1', [agentsMd], { work: 'T-7' })
 * ```
 */
export let unsaid = async (
  g: Graph,
  path: string,
  files: string[],
  as: As = {},
): Promise<string[]> => {
  let { worn, here } = await resolved(g, path, as)
  if (!worn) return files
  let said = [worn, ...here && within(worn, here) ? [here] : []]
    .map(projection(g.vocab))
  return files.filter((f) => !said.includes(f))
}
