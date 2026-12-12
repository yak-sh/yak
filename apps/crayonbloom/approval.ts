// The person step before printing: once @yaks/print has composed a book's print
// document, the workflow's "Approve the print document" builder (seed.json)
// asks the book's owner, as a decision in their Updates and on the studio's
// print card, whether to print it as it looks. Only an approved document is
// quoted; a new document (pages changed, prepared again) is asked anew.
import type { Bundle } from '@yaks/graph'
import { markdown } from '@yaks/text'
import { identifier, Refusal, type Store } from '@yaks/store'
import type { Book } from './model.ts'
import { APPROVE, CHANGE } from './approve.ts'

type Binding = {
  entities: string[]
  vars: { title: string; owner: string; revision: string }
}

/** The builder's step: one decision for the book's reviewed document. */
export let ask = ({ entities: [book], vars }: Binding, base: URL) => ({
  outputs: [{
    slot: 'approval',
    inputs: [book],
    components: {
      task: {},
      filed: { assignee: vars.owner },
      decision: {
        question: `[Check the cover and every page](${new URL(
          'studio/book/' + identifier(book),
          base,
        )}). Is “${
          markdown(vars.title)
        }” ready to print? You’ll see the price with shipping before you pay.`,
        choices: [
          {
            label: APPROVE,
            description:
              'Keep these pages and see the price. You can still decide whether to order.',
          },
          {
            label: CHANGE,
            description:
              'Make a change, then check the new preview before you order.',
          },
        ],
        recommended: APPROVE,
      },
      print_approval: { book, revision: vars.revision },
      doc: { title: `Approve “${vars.title}” for print` },
    },
  }],
})

export type Approval = { decision: string; choice?: string }

/** The question asked of a book's reviewed document, and its answer. */
export let approval = async (
  db: Store,
  book: Book,
): Promise<Approval | null> => {
  let revision = book.book_print_review?.revision
  if (!revision) return null
  let [asked] = await db.query(
    `.print_approval.book=${book.entity.eid}&.print_approval.revision=${
      identifier(revision)
    }&.built.current=true&?decided`,
  ) as Bundle[]
  if (!asked) return null
  let choice = (asked.decided as { choice?: string } | undefined)?.choice
  return { decision: asked.entity.eid, ...choice ? { choice } : {} }
}

/** The owner's answer, from the studio. */
export let answer = async (
  db: Store,
  book: Book,
  choice: unknown,
  decision?: unknown,
) => {
  if (choice !== APPROVE && choice !== CHANGE) {
    throw new Refusal('Choose to approve the document or change pages.')
  }
  let asked = await approval(db, book)
  if (!asked) {
    throw new Refusal('This book’s print document is still being prepared.')
  }
  if (decision !== undefined && decision !== asked.decision) {
    throw new Refusal(
      'The preview changed. Check the new pages before you approve them.',
      409,
    )
  }
  if (asked.choice === choice) return asked
  if (
    asked.choice || !await db.guarded([{
      entity: { eid: identifier(asked.decision) },
      decided: { choice },
      $was: { decided: { '': null } },
    }])
  ) {
    throw new Refusal(
      'You’ve already answered for this preview. Reopen the book to see your choice.',
      409,
    )
  }
  return { ...asked, choice }
}

/** Whether the document a quote is for was approved by its owner. */
export let approved = async (db: Store, book: Book) =>
  (await approval(db, book))?.choice === APPROVE
