/** The header a caller names one write by, across its sends. */
export let IDEMPOTENCY: string = 'idempotency-key'

/** The connector keeps one release receipt across transport retries. */
export let DEPLOY_RECEIPTS = 'x-yak-deploy-receipts'

/** Prefix for a durable write owned by the page's person across web processes.
 * Older keys keep their original receipt namespace. */
export let PERSON_OUTBOX = 'outbox:person:'

/** The header a door adds to a failure already reported at its source. */
export let FILED: string = 'x-yak-filed'
