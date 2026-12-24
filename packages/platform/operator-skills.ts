// The skills a space keeps (D-160631): @yaks/persona's `skill{…}` rows with
// `doc{title, body}` and `content{body}`, in the space's Operator store beside
// its persona. Its Operator is offered them as any session is (@yaks/harness
// `skillItems`, `skillRead`). A person's connected Claude is offered those of
// every space they write in, through @yaks/mcp's skills extension, beside the
// guide's pages. The host lends the read of a space's store.
import type { Bundle, Graph } from '@yaks/graph'
import type { SkillFiles } from '@yaks/mcp/skills'
import { writes } from '@yaks/member'
import { repoSkills } from '@yaks/persona/skills'
import { renderSkill } from '@yaks/persona/skill-text'
import { caught } from '@yaks/workerd/defects'
import { refuse } from '@yaks/tools/arguments'
import type { Role, Space } from './directory-types.ts'
import type { Upstream } from './upstream.ts'

/** The Operator store's route keeping a copy of a shared skill
 * ({@link keepCopy}). */
export let KEEP = '/operator/skill/keep'

// A skill's name as the Agent Skills format takes it, as @yaks/mcp checks
// it: one row that is not is left out of the listing rather than refusing
// all of them.
let NAME = /^[\p{Ll}\p{Lo}\p{N}]+(?:-[\p{Ll}\p{Lo}\p{N}]+)*$/u

/** Each of a store's skills, as its SKILL.md by path. */
export let kept = (skills: Bundle[]): Record<string, string> =>
  Object.fromEntries(
    skills.flatMap((b) => {
      let title = String((b.doc as { title: string }).title)
      let about = String((b.doc as { body?: string }).body ?? '')
      if (!NAME.test(title) || [...title].length > 64) return []
      if ([...about].length > 1024) return []
      return [[
        `${title}/SKILL.md`,
        renderSkill({ doc: b.doc, skill: b.skill, content: b.content }),
      ]]
    }),
  )

let encoder = new TextEncoder()

/**
 * The skills of every space among `seats` its holder writes in, as one
 * snapshot for @yaks/mcp `attachSkills`:
 * `.claude/skills/<space>/<title>/SKILL.md`. `skills` reads a space's as the
 * caller; a space whose Operator cannot answer is reported and left out.
 */
export let spaceSkills = async (
  seats: { space: Space; role: Role }[],
  skills: (space: Space, role: Role) => Promise<Bundle[]>,
): Promise<SkillFiles> => {
  let theirs = seats.filter((s) => writes(s.role) && !s.space.trashed)
  let each = await Promise.all(theirs.map(async ({ space, role }) => {
    try {
      let files = kept(await skills(space, role))
      return Object.entries(files).map(([path, text]) =>
        [`.claude/skills/${space.slug}/${path}`, encoder.encode(text)] as const
      )
    } catch (error) {
      caught(error, { request: 'space skills', space: space.eid })
      return []
    }
  }))
  return { scope: 'spaces', files: new Map(each.flat()) }
}

/** A skill as one space shares it and another keeps it: its name, the line
 * saying when to use it, its instructions and its frontmatter. */
export type SkillText = {
  title: string
  description: string
  body: string
  skill: Record<string, unknown>
}

let textOf = (b: Bundle): SkillText => ({
  title: String((b.doc as { title?: string }).title ?? ''),
  description: String((b.doc as { body?: string }).body ?? ''),
  body: String((b.content as { body?: string } | undefined)?.body ?? ''),
  skill: (b.skill ?? {}) as Record<string, unknown>,
})

let skillNamed = (skills: Bundle[], title: string): Bundle | undefined =>
  skills.find((b) => (b.doc as { title?: string }).title == title)

/** A skill a space keeps, with the offer it was copied from, if any. */
export type KeptSkill = SkillText & {
  eid: string
  installed: { of?: string; version?: number } | null
  upstream: Upstream | null
}

/** The text of the skill called `title` among `skills`, or null. */
export let skillText = (
  skills: Bundle[],
  title: string,
): KeptSkill | null => {
  let b = skillNamed(skills, title)
  return b
    ? {
      eid: b.entity.eid,
      ...textOf(b),
      installed: (b.installed ?? null) as
        | { of?: string; version?: number }
        | null,
      upstream: (b.upstream ?? null) as Upstream | null,
    }
    : null
}

/** The skill called `title` among a space's `skills`; refused where it keeps
 * none. */
export let skillAt = (skills: Bundle[], title: string): KeptSkill => {
  let found = skillText(skills, title)
  if (!found) {
    throw refuse('missing', `this space keeps no skill called ${title}`)
  }
  return found
}

/** A shared skill's copy: its text, where it came from when someone outside
 * yaks.app wrote it, and the offer and version it took. */
export type Copy = SkillText & {
  of: string
  version: number
  upstream?: Upstream | null
}

/**
 * Keep a copy of a shared skill under its title: a new row (`fresh`), or the text of
 * the copy already kept from the same offer replaced, which is an update. A
 * skill of the space's own, or one copied from another offer, under the same
 * title is refused: a store keeps one skill per title. Answers the row and
 * the text it held before, if any.
 */
export let keepCopy = async (
  g: Graph,
  copy: Copy,
  by: string,
  fresh: string = crypto.randomUUID(),
): Promise<{ eid: string; was: SkillText | null }> => {
  let held = skillNamed(await repoSkills(g), copy.title)
  let of = (held?.installed as { of?: string } | undefined)?.of
  if (held && of != copy.of) {
    throw refuse(
      'conflict',
      `this space already keeps a skill called ${copy.title} — install ` +
        'this one under another title (as: …)',
    )
  }
  let eid = held?.entity.eid ?? fresh
  await g.apply([{
    entity: { eid },
    doc: { title: copy.title, body: copy.description },
    content: { body: copy.body },
    skill: copy.skill,
    installed: { of: copy.of, version: copy.version },
    // A copy of someone else's text keeps their notice (shared-skill.ts).
    upstream: copy.upstream ?? null,
    $actor: { by },
  }], { trusted: true })
  return { eid, was: held ? textOf(held) : null }
}

/** Keep `copy` in a space ({@link keepCopy}) through `ask`, which posts to its
 * Operator store's {@link KEEP} as the caller. A refusal there is the caller's
 * refusal. */
export let keepIn = async (
  ask: (path: string, body: object) => Promise<Response>,
  copy: Copy,
): Promise<{ eid: string; was: SkillText | null }> => {
  let answer = await ask(KEEP, { copy })
  let said = await answer.json().catch(() => ({})) as
    & { eid: string; was: SkillText | null }
    & { code?: string; message?: string }
  if (!answer.ok) {
    if (said.code && said.message) throw refuse(said.code, said.message)
    throw new Error(`${KEEP} answered ${answer.status}`)
  }
  return said
}
