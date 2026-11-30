// These rules join the lookup's handoff and original. A PDF waits for the same
// extraction receipt History uses. The attempt is the command's durable input.
let handoff = '$attempt .work_attempt, +!research_review_requested; ' +
  '$task .work_review.attempt=$attempt, !completed, !cancelled; ' +
  '$tool .tool.name=research_review_lookup; +call.to=$tool, +call.source=$attempt'
let original =
  '$task .work_review.evidence=$evidence; $evidence .work_evidence.attachment=$file'

export let reviewWords = {
  research_review_requested: {
    component: true,
    type: 'object',
    properties: {},
    description:
      'A lookup submission or answer that has queued an agent review.',
  },
  research_review_lookup: {
    tool: true,
    worker: '/research/review-lookup',
    floor: 'editor',
    discoverable: false,
    description:
      'Read a submitted lookup and record its cited findings and next step.',
    input: {},
  },
  research_review_pdf: {
    rule: true,
    match: handoff + '; ' + original +
      '; $file .attachment.mime=application/pdf & (.document_text|.failed)',
  },
  research_review_image: {
    rule: true,
    match: handoff + '; ' + original + '; $file .attachment.mime~="image/"',
  },
  research_review_negative: {
    rule: true,
    match:
      '$attempt .work_attempt.outcome=negative, +!research_review_requested; ' +
      '$task .work_review.attempt=$attempt, !completed, !cancelled; ' +
      '$tool .tool.name=research_review_lookup; +call.to=$tool, +call.source=$attempt',
  },
  research_review_answer: {
    rule: true,
    match: '$reply .comment.reply_to=$question, +!research_review_requested; ' +
      '$question .work_question.label, .comment.target=$task, .completed; ' +
      '$task .work_review.attempt=$attempt, !completed, !cancelled; ' +
      '$tool .tool.name=research_review_lookup; +call.to=$tool, +call.source=$attempt',
  },
}
