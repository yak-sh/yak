let handoff = '$attempt .work_attempt, +!research_review_requested; ' +
  '$task .work_review.attempt=$attempt, !completed, !cancelled; ' +
  '$tool .tool.name=research_review_lookup; +call.to=$tool, +call.source=$attempt'

export let reviewWords = {
  research_review_requested: {
    component: true,
    type: 'object',
    properties: {},
    description:
      'A submitted lookup that has queued its Operator conversation.',
  },
  research_review_lookup: {
    tool: true,
    worker: '/research/review-lookup',
    floor: 'editor',
    discoverable: false,
    description:
      'Send a submitted lookup and its saved originals to the lead’s Operator conversation.',
    input: {},
  },
  research_review_original: {
    rule: true,
    match: handoff + '; $attempt .work_attempt.outcome=found; ' +
      '$task .work_review.evidence=$evidence; $evidence .work_evidence',
  },
  research_review_negative: {
    rule: true,
    match: handoff + '; $attempt .work_attempt.outcome=negative',
  },
}
