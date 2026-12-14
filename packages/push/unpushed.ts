// A push service's refusal, which every transport throws alike.

/** A push service refused a message for a reason other than a dead
 * subscription. A timeout, rate limit or service outage carries `retry`,
 * honoring Retry-After or waiting a second by default. */
export class Unpushed extends Error {
  status: number
  retry?: { after: number }
  constructor(status: number, why: string, after = 1000) {
    super(`The push service answered ${status}${why ? `: ${why}` : ''}`)
    this.status = status
    if (status == 408 || status == 429 || status >= 500) {
      this.retry = { after }
    }
  }
}
