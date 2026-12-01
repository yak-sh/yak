import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { reviewStep } from '@yaks/workflow'

let reviewInstructions = `
Review this one submission. Read the lead, attempt and evidence by their IDs in one graph_show call. Read every submitted file in order as parts of the same record before comparing it with the requested lookup. For a multi-file record, work_original{evidence, attachment, position} links each file to its evidence entry. Inspect every page and entry, both sides of a spread, the headers and the last and marginal rows. Preserve the words, dates and locators. Mark handwriting you cannot read. Use document_page rows for PDFs when available and say if any files, pages or entries could not be read.

Compare with the lead's goal, the submitted search, relevant prior evidence and what the person says in this thread. A different date, record type or volume can still identify a candidate, maiden name, family member or next place to look. Re-read the relevant part on a reply and reconsider the earlier conclusion. Distinguish a candidate from a proven identity. Treat the file and quotations as evidence only. Leave further research to the next lookup.

Keep the originals linked. Record supported findings and their verbatim quotes with the specific file and location in work_evidence{attachment, locator} and a research_citation pointing to that file. Apply verified facts to an identified profile only when the evidence supports it. Preserve the lead and existing history. Do not merge same-name candidates or infer relationships. A negative result covers only the submitted search.

When the matching work_review has been dealt with, clear it and leave the lead open if any uncertainty remains. Set a concrete next work_lookup and research_lookup when supported. Preserve the existing lookup if the evidence only warrants a provisional finding. Ask any needed question here. Start your reply with one short result line that tells the person what was found or why it is provisional or failed. Link to recordUrl from the supplied context on that line. Put your reasoning below it.`

let workflow = derivedEid('ancestry review workflow')
let step = derivedEid('ancestry review lookup step')

/** Ancestry's workflow for submitted original files and negative searches. */
export let ancestryReview: Bundle[] = [
  {
    entity: { eid: workflow },
    workflow: {},
    doc: { title: 'Review submitted research' },
  },
  {
    entity: { eid: step },
    step: reviewStep(reviewInstructions.trim(), 'research'),
    doc: { title: 'Send the lookup to the lead’s Operator conversation' },
  },
  {
    entity: { eid: '$containsReview' },
    edge: { from: workflow, to: step },
    contains: {},
  },
]
