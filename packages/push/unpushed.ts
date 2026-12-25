// A push service's refusal, which every transport throws alike.

/** A push service refused a message for a reason other than a dead
 * subscription, or did not answer (`status` 0). A timeout, a rate limit, a
 * service outage or a connection never made carries `retry`, honoring
 * Retry-After or waiting a second by default. */
export class Unpushed extends Error {
  status: number
  retry?: { after: number }
  /** an observer was told of it (@yaks/outside `CallFailed`), so a reporter
   * that meets it has nothing to add */
  counted = false
  constructor(status: number, why: string, after = 1000) {
    super(
      `The push service ${status ? `answered ${status}` : 'did not answer'}${
        why ? `: ${why}` : ''
      }`,
    )
    this.status = status
    if (status == 408 || status == 429 || status >= 500) {
      this.retry = { after }
    }
  }
}
