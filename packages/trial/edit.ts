/** An edit to what an agent reads: one part of it left out, or given other
 * text. What is edited is a persona as worn, or what a door offers a connected
 * agent, and nothing is written where either lives: the edited text is a
 * variant, tried beside the one it came from.
 *
 * A part is named by:
 *
 * - a document's id, or `skill:<title>`, of a persona: its own text or a
 *   document it contains;
 * - `instructions`, `tool:<name>` (its description) or `guide:<page>` (the
 *   page as the `guide` tool answers it) of a door's offer.
 * @module
 */
import type { Bundle } from '@yaks/graph'
import { changed, type Worn } from '@yaks/persona'
import { pageOf } from './feature.ts'

/** Leave `part` out, or, given `with`, put that text in its place. */
export type Edit = { part: string; with?: string }

/** What a door hands an agent that an edit can reach. */
export type Offered = {
  instructions: string
  tools: { name: string; description: string }[]
  /** the guide pages answered here and not by the door: a page's text, or
   * null where there is no such page */
  guides?: Record<string, string | null>
}

/** An edited text as its `variant` row keeps it. */
export type Varied = { body: string; from: string; edits: Edit[] }

/** The document of a persona a part names, by eid or `skill:<title>`. */
export let docOf = (worn: Worn, part: string): Bundle => {
  let found = [worn.persona, ...worn.contains].find((b) =>
    b.entity.eid == part ||
    b.skill && `skill:${(b.doc as { title?: string })?.title}` == part
  )
  if (!found) throw new Error(`the persona holds no ${part}`)
  return found
}

let rewear = (worn: Worn, { part, with: text }: Edit): Worn => {
  let b = docOf(worn, part)
  // A persona is not without its own document, only without its words.
  return changed(worn, b.entity.eid, b == worn.persona ? text ?? '' : text)
}

let reoffer = <O extends Offered>(o: O, { part, with: text }: Edit): O => {
  if (part == 'instructions') return { ...o, instructions: text ?? '' }
  let at = part.indexOf(':')
  let kind = part.slice(0, at), name = part.slice(at + 1)
  let has = (tool: string) => o.tools.some((t) => t.name == tool)
  if (kind == 'tool' && has(name)) {
    return {
      ...o,
      tools: text == null
        ? o.tools.filter((t) => t.name != name)
        : o.tools.map((t) => t.name == name ? { ...t, description: text } : t),
    }
  }
  if (kind == 'guide' && name && has('guide')) {
    return { ...o, guides: { ...o.guides, [pageOf(name)]: text ?? null } }
  }
  throw new Error(`the door hands an agent no ${part}`)
}

/// let doc = (eid: string, title: string, more = {}) => ({ entity: { eid }, doc: { title, body: title }, ...more })
/// let worn = { persona: doc('p', 'P'), contains: [doc('a', 'A'), doc('s', 'testing', { skill: {} })], names: [], topics: [], tools: [], queries: [], goals: [] }
/// let said = { handed: worn, from: 'whole', say: (w: typeof worn) => [w.persona, ...w.contains].map((b) => b.doc.body).join('|') }
/// edited(said, [{ part: 'a' }]).variant -> { body: 'P|testing', from: 'whole', edits: [{ part: 'a' }] }
/// edited(said, [{ part: 'a', with: 'B' }]).variant -> { body: 'P|B|testing', from: 'whole', edits: [{ part: 'a', with: 'B' }] }
/// edited(said, [{ part: 'skill:testing' }]).variant.body -> 'P|A'
/// edited(said, [{ part: 'p', with: 'Q' }]).variant.body -> 'Q|A|testing'
/// let door = { instructions: 'Hi', tools: [{ name: 'guide', description: 'Pages' }, { name: 'role_set', description: 'Roles' }] }
/// let shown = { handed: door, from: 'whole', say: (o: object) => JSON.stringify(o) }
/// edited(shown, [{ part: 'instructions' }]).handed.instructions -> ''
/// edited(shown, [{ part: 'tool:role_set' }]).handed.tools.map((t) => t.name) -> ['guide']
/// edited(shown, [{ part: 'tool:role_set', with: 'Who may' }]).handed.tools[1] -> { name: 'role_set', description: 'Who may' }
/// edited(shown, [{ part: 'guide:roles' }, { part: 'guide:mail', with: 'Mail' }]).handed.guides -> { roles: null, mail: 'Mail' }
/** What an agent is handed with each edit made, and the variant that is: its
 * text as `say` prints it, the variant it is `from`, and the edits. An edit
 * naming a part that isn't there, or changing nothing, throws. */
export let edited = <H extends Worn | Offered>(
  o: { handed: H; from: string; say: (handed: H) => string },
  edits: Edit[],
): { handed: H; variant: Varied } => {
  let handed = edits.reduce<Worn | Offered>(
    (h, e) => 'persona' in h ? rewear(h, e) : reoffer(h, e),
    o.handed,
  ) as H
  let body = o.say(handed)
  if (body == o.say(o.handed)) {
    throw new Error(
      `editing ${edits.map((e) => e.part).join(', ')} changes nothing`,
    )
  }
  return { handed, variant: { body, from: o.from, edits } }
}

/// answered({ guides: { mail: 'Mail', roles: null } }, 'Mail.md') -> 'Mail'
/// answered({ guides: { mail: 'Mail', roles: null } }, 'roles') -> 'There is no guide page `roles`.'
/// answered({ guides: { mail: 'Mail' } }, 'forms') -> undefined
/** What an edited offer answers for a guide page, or nothing where the door
 * answers it. */
export let answered = (
  { guides }: Pick<Offered, 'guides'>,
  page: unknown,
): string | undefined => {
  let name = pageOf(page)
  if (!guides || !Object.hasOwn(guides, name)) return undefined
  return guides[name] ?? `There is no guide page \`${name}\`.`
}

let list = (v: unknown): string[] => Array.isArray(v) ? v.map(String) : []

/// await editsIn({ leave: ['M-1+M-2'], replace: ['tool:a=@a.md'] }, (path) => Promise.resolve(`${path}\n`)) -> [[{ part: 'M-1' }, { part: 'M-2' }], [{ part: 'tool:a', with: 'a.md' }]]
/** The edits a command line asks for, a group per option: `--leave
 * <part>+<part>` and `--replace <part>=@<file>`. */
export let editsIn = async (
  args: { leave?: unknown; replace?: unknown },
  read: (path: string) => Promise<string>,
): Promise<Edit[][]> => [
  ...list(args.leave).map((g) => g.split('+').map((part) => ({ part }))),
  ...await Promise.all(
    list(args.replace).map(async (said) => {
      let at = said.indexOf('=@')
      if (at < 1) throw new Error(`--replace takes <part>=@<file>, not ${said}`)
      let text = await read(said.slice(at + 2))
      return [{ part: said.slice(0, at), with: text.trimEnd() }]
    }),
  ),
]
