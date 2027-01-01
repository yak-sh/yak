/** What a space's owner agrees to when they turn on face recognition: the
 * version their consent records, and the words their approval carries.
 *
 * @module
 */

/** The version of the terms an owner's consent is recorded under. */
export let RECOGNITION_TERMS: string = '2026-11-28'

/** The terms an owner reads beside Approve, as Markdown. */
export let RECOGNITION_SAYS: string =
  'Face recognition creates biometric face templates to find and group ' +
  'matching faces in this space. The person or organization operating this ' +
  'space controls how the feature is used. yaks.app processes face ' +
  'recognition data on your space’s documented instructions and keeps ' +
  'templates within the space.\n\n' +
  'By approving, I confirm I’m authorized to act for this space. Before ' +
  'processing anyone’s face, I will make sure our use is lawful, give the ' +
  'required notices, and obtain and document any required consent or written ' +
  'release. I will follow our retention and deletion schedule and honor ' +
  'privacy requests. Approving does not give consent on behalf of anyone in ' +
  'a photo.\n\n' +
  '[Terms of service](https://yaks.app/terms#face-recognition)'
