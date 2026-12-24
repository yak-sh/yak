/**
 * Keeping a copy of a shared skill in a space: the copy's row written to its
 * Operator store's `/apply` (yaks.app's operator-api.ts) by the kernel, which
 * takes the place of the copy already kept from the same offer
 * (./operator-skills.ts `keepCopy`).
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'
import type { Copy, SkillText } from './operator-skills.ts'

/** The write that keeps `copy`, as the row `eid` where none is kept yet.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let copy = {
 *   title: 'tidy',
 *   description: 'Use to tidy.',
 *   body: 'Tidy up.',
 *   skill: { invoke: 'both' },
 *   of: 'o1',
 *   version: 2,
 *   upstream: null,
 * }
 * equal(copyAsked(operatorSkillCopy('s1', copy)), copy)
 * equal(copyAsked([{ entity: { eid: 's1' }, skill: {}, doc: {} }]), undefined)
 * equal(copyAsked([]), undefined)
 * ```
 */
export let operatorSkillCopy = (eid: string, copy: Copy): Bundle[] => [{
  entity: { eid },
  doc: { title: copy.title, body: copy.description },
  content: { body: copy.body },
  skill: copy.skill,
  installed: { of: copy.of, version: copy.version },
  upstream: copy.upstream ?? null,
}]

/** The copy `bundles` keep, when that is all they do. */
export let copyAsked = (bundles: Bundle[]): Copy | undefined => {
  let [b] = bundles
  let { of, version } = (b?.installed ?? {}) as Partial<Copy>
  if (bundles.length != 1 || !b.skill || !of || version == null) return
  let doc = b.doc as { title: string; body: string }
  return {
    title: doc.title,
    description: doc.body,
    body: (b.content as { body: string }).body,
    skill: b.skill as Copy['skill'],
    of,
    version,
    upstream: (b.upstream ?? null) as Copy['upstream'],
  }
}

/** The row it is answered with: the skill kept, holding the text it replaced
 * where there was one.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let was = { title: 'tidy', description: 'Old.', body: 'Sweep.', skill: {} }
 * equal(copiedOf([copiedRow({ eid: 's1', was })]), { eid: 's1', was })
 * equal(copiedOf([copiedRow({ eid: 's1', was: null })]), { eid: 's1', was: null })
 * ```
 */
export let copiedRow = (
  { eid, was }: { eid: string; was: SkillText | null },
): Bundle => ({
  entity: { eid },
  ...was
    ? {
      doc: { title: was.title, body: was.description },
      content: { body: was.body },
      skill: was.skill,
    }
    : {},
})

/** What was kept, off that row. */
export let copiedOf = (
  [row]: Bundle[],
): { eid: string; was: SkillText | null } => {
  let doc = row.doc as { title: string; body: string } | undefined
  return {
    eid: row.entity.eid,
    was: doc
      ? {
        title: doc.title,
        description: doc.body,
        body: (row.content as { body: string }).body,
        skill: row.skill as SkillText['skill'],
      }
      : null,
  }
}
