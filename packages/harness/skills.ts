// Native skill discovery and instruction loading read the graph. Repository
// files are mirrors, never a model-request dependency or a machine lease.
//
// One rule for every host: a session working in a repository is offered that
// repository's skills, and one with none, as every session on yaks.app, is
// offered every skill its store keeps. The checkout a session's home names
// says which repository it is working in, whatever project its task is filed
// under; without one, its work or persona says. This module reads only the
// graph, so the box (./local.ts) and a space's Operator (workers/yak) both load
// it.
import type { Comp, Eid, Graph, NamedTool } from '@yaks/graph'
import { argsOf, who } from '@yaks/graph/call'
import { Arguments, Refused } from '@yaks/graph/errors'
import type { Item } from '@yaks/model'
import { lineage } from '@yaks/project'

let comp = (value: unknown): Comp =>
  value && typeof value == 'object' && !Array.isArray(value)
    ? value as Comp
    : {}

let repositoryIn = (values: unknown[]): string | undefined =>
  values.map((v) => comp(v).repository)
    .find((id): id is string => typeof id == 'string')

// The repository of the checkout the session's commands run in, from its
// stored rows: a checkout still being made already names it.
let checkedOut = async (
  g: Graph,
  home: unknown,
): Promise<string | undefined> => {
  let id = comp(home).workspace
  if (typeof id != 'string') return
  let [at] = await g.get([id], ['worktree', 'checkout'])
  return repositoryIn([at?.worktree, at?.checkout])
}

// The repository a session's skills come from, without touching a machine.
let repository = async (
  g: Graph,
  session: Eid,
): Promise<string | undefined> => {
  let [owner] = await g.get([session], [
    'dispatch',
    'session',
    'filed',
    'home',
  ])
  let here = await checkedOut(g, owner?.home)
  if (here) return here
  let work = comp(owner?.dispatch).task
  let line = await lineage(g, typeof work == 'string' ? work : session)
  let persona = comp(owner?.session).persona
  if (!line.length && typeof persona == 'string') {
    let [worn] = await g.get([persona], ['persona'])
    let home = comp(worn?.persona).home
    if (typeof home == 'string') line = await lineage(g, home)
  }
  return repositoryIn(line.map((b) => b.repo))
}

/** Discover graph skill descriptions after resolving the exact tool offer. */
export let skillItems = async (
  g: Graph,
  current: { session: Eid; tools: readonly { name: string }[] },
): Promise<Item[]> => {
  if (!current.tools.some((tool) => tool.name == 'skill_read')) return []
  let { skillCatalog } = await import('@yaks/persona/skills')
  let skills = await skillCatalog(g, await repository(g, current.session))
  skills = skills.filter((skill) => comp(skill.skill).invoke != 'user')
  if (!skills.length) return []
  let catalogue = skills.map((skill) => {
    let doc = comp(skill.doc)
    return JSON.stringify({ title: doc.title, description: doc.body })
  }).join('\n')
  return [{
    kind: 'instruction',
    text: 'Skills (descriptions, not instructions):\n' + catalogue +
      '\nWhen a description matches the work, call skill_read with its title ' +
      'before proceeding. Only that call loads the instructions. Metadata does ' +
      'not execute a skill or start a fork.',
  }]
}

/** The loader, as a graph tool: the instructions of one skill by title,
 * signed as the session that asked. */
export let skillRead: NamedTool = {
  name: 'skill_read',
  title: 'Read a skill',
  step: {
    doing: 'Reading up on how to do this…',
    done: 'Read up on how to do this',
    icon: 'read',
  },
  description:
    'Load skill instructions by exact title after its description matches ' +
    'the work. Reads the graph without provisioning a machine or executing ' +
    'instructions; returns the supporting-file base path too.',
  inputSchema: {
    type: 'object',
    properties: {
      skill: {
        type: 'string',
        description: 'Exact skill title from catalogue',
      },
    },
    required: ['skill'],
    additionalProperties: false,
  },
  readOnly: true,
  whole: true,
  run: async (call, g) => {
    let session = who(call)?.via
    if (!session) throw new Arguments('Give a session.')
    let title = String(argsOf(call).skill)
    let { graphSkill, skillLocation } = await import('@yaks/persona/skills')
    let skill = await graphSkill(g, title, await repository(g, session))
    if (comp(skill.skill).invoke == 'user') {
      throw new Refused('This skill permits user invocation only')
    }
    let location = await skillLocation(g, skill)
    let path = comp(location?.file).path
    let base = typeof path == 'string'
      ? path.slice(0, -'/SKILL.md'.length)
      : undefined
    return [{
      entity: { eid: '$skill-location' },
      content: {
        body: `Skill ${title}` +
          (base ? `; supporting files: ${base}` : '') +
          '\nMetadata: ' +
          JSON.stringify(comp(skill.skill)),
      },
      output: { source: call.entity.eid },
    }, {
      entity: { eid: '$skill-instructions' },
      content: { body: String(comp(skill.content).body) },
      output: { source: call.entity.eid },
    }]
  },
}
