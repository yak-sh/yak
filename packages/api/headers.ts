/** The header a caller names one write by, across its sends. */
export let IDEMPOTENCY: string = 'idempotency-key'

/** The connector keeps one release receipt across transport retries. */
export let DEPLOY_RECEIPTS = 'x-yak-deploy-receipts'

/** Prefix for a durable write owned by the page's person across web processes.
 * Older keys keep their original receipt namespace. */
export let PERSON_OUTBOX = 'outbox:person:'

/** The header a door adds to a failure already reported at its source. */
export let FILED: string = 'x-yak-filed'

/** The header on a 4xx that is a refusal somebody meant, where its body can't
 * say so to the page's reporter (@yaks/tracker/report `meant`): a HEAD's, a
 * page's, or an app's own worker's. */
export let REFUSED: string = 'x-yak-refused'

/** How many rows a write deleted that its answer leaves out, the caller not
 * being one who may read them. Absent when it lists every one. */
export let UNREAD: string = 'x-yak-unread'
