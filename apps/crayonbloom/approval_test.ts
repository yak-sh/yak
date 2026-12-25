// The print approval step over a store in memory: the decision the builder's
// step writes for a book's reviewed document, and what the owner's answer to
// it lets be quoted.
import { equal, test } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import type { Bundle } from '@yaks/graph'
import type { VocabDoc } from '@yaks/vocab'
import manifest from './vocab.json' with { type: 'json' }
import { answer, approval, approved, ask } from './approval.ts'
import { APPROVE, CHANGE } from './approve.ts'
import type { Book } from './model.ts'
import { memory } from '../printbound/storefront_fixture.ts'

let OWNER = '00000000-0000-4000-8000-000000000001'
let text = { type: 'string' }
let word = (properties: Record<string, unknown> = {}) => ({
  component: true,
  type: 'object',
  properties,
})
// The platform's words a decision is made of.
let words = {
  $defs: {
    ...manifest.$defs,
    task: word(),
    filed: word({ assignee: text }),
    decision: word({
      question: text,
      choices: { type: 'array' },
      recommended: text,
    }),
    decided: word({ choice: text }),
  },
} as unknown as VocabDoc

// A book whose document `revision` was asked about, as the builder keeps it.
let asked = async (revision = crypto.randomUUID() as string) => {
  let { g, db } = memory(words)
  let id = crypto.randomUUID()
  let book = {
    entity: { eid: id },
    coloring_book: { owner: OWNER },
    book_print_review: { revision },
  } as unknown as Book
  let [{ components }] = ask(
    { entities: [id], vars: { title: 'Bridge', owner: OWNER, revision } },
    new URL('https://ada.yaks.app/cookbook/'),
  ).outputs
  let decision = crypto.randomUUID()
  let build = crypto.randomUUID()
  await g.apply([
    { entity: { eid: id }, coloring_book: { owner: OWNER } },
    {
      entity: { eid: decision },
      ...components,
      built: { build, current: true },
    } as Bundle,
  ])
  return { db, book, decision, components }
}

let open = await asked(), changed = await asked(), agreed = await asked()

test('the owner is asked to check the book’s own pages', () => {
  let { components, book } = open
  equal(components.filed.assignee, OWNER)
  equal(
    components.decision.question.includes(
      'https://ada.yaks.app/cookbook/studio/book/' + book.entity.eid,
    ),
    true,
  )
})

test('only the owner’s approval of the document on the book lets it be quoted', async () => {
  let { db, book, decision } = agreed
  equal(await approved(db, book), false)
  await assertRejects(() => answer(db, book, 'maybe', decision))
  await assertRejects(() => answer(db, book, APPROVE, crypto.randomUUID()))
  await answer(db, book, APPROVE, decision)
  equal(await approved(db, book), true)
  equal((await answer(db, book, APPROVE)).choice, APPROVE)
  await assertRejects(() => answer(db, book, CHANGE))
  // Prepared again: the new document has not been asked about yet.
  let next = {
    ...book,
    book_print_review: { revision: crypto.randomUUID() },
  } as Book
  equal(await approval(db, next), null)
  await assertRejects(() => answer(db, next, APPROVE, decision))
})

test('asking to change pages keeps the document from being quoted', async () => {
  let { db, book, decision } = changed
  await answer(db, book, CHANGE, decision)
  equal(await approved(db, book), false)
})
