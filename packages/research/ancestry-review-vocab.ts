let queue = '$task .work_review.attempt=$attempt, !completed, !cancelled; ' +
  '$tool .tool.name=research_review_lookup; +call.to=$tool, +call.source=$attempt'
let handoff = '$attempt .work_attempt, +!research_review_requested; ' + queue

export let reviewWords = {
  research_review_requested: {
    component: true,
    type: 'object',
    properties: {},
    description:
      'A lookup submission or retry that has queued its Operator review.',
  },
  research_review_retry: {
    component: true,
    type: 'object',
    description: 'A request to retry sending a saved lookup to the Operator.',
    properties: {
      attempt: {
        type: 'string',
        ref: 'work_attempt',
        death: 'cascade',
        description: 'The submitted lookup to send again.',
      },
    },
    required: ['attempt'],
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
  research_review_retried: {
    rule: true,
    description: 'Queue the saved lookup again while it still awaits review.',
    match:
      '$retry .research_review_retry.attempt=$attempt, +!research_review_requested; ' +
      queue,
  },
}
