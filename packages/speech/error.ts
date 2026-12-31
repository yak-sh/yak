// A provider's refusal, in a file of its own: the providers mod.ts gathers
// throw it, and loading one of them first must not load mod.ts.

/** A provider's refusal: `status` is its HTTP status, and `retry` says a
 * later try may go through (a 429 or 5xx, or no answer at all). */
export class SpeechError extends Error {
  readonly status: number
  readonly retry: boolean
  /** its failure was told to an observer already (@yaks/outside
   * `CallFailed`), so a reporter that meets it adds nothing */
  readonly counted: boolean
  constructor(message: string, status = 0, options?: ErrorOptions) {
    super(message, options)
    let cause = options?.cause as { counted?: unknown } | undefined
    this.counted = cause?.counted === true
    this.name = 'SpeechError'
    this.status = status
    this.retry = status == 0 || status == 429 || status >= 500
  }
}
