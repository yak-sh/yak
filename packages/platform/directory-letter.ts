// A letter the platform writes through the directory.
export type Letter = {
  to: string | string[]
  subject: string
  body: string
  replyTo?: string
  // Who the reader sees it from, where not the platform (signin.ts
  // `codeLetter`, the Operator's).
  name?: string
  // The address it leaves from, where not the platform's: a space's own,
  // whose Operator it is from (@yaks/platform/letters `envelope`). A reply
  // goes there unless `replyTo` says otherwise.
  from?: string
  /** the entity it concerns */
  about?: string
}
