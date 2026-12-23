// Text and preview data shared by the sign-in card and code delivery.
/** What giving a number on the sign-in card agrees to, said beside the box
 * (pages.ts `askEmail`) word for word as the toll-free verification was filed
 * (T-138775), Terms and Privacy after it: the code alone. Texts from the
 * Operator wait for the consent its own page or a sign-up text gives. */
export let CODE_NOTE: string =
  "We'll text a sign-in code to this number. Msg & data rates may apply. Reply STOP to opt out, HELP for help."

export type Copy = {
  title: string
  image?: string
  free: boolean
  pressed?: boolean
}
