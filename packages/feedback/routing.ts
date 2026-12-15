/** Routing an app visitor's feedback and the replies to it. @module */

import type { Page } from './page.ts'

type Origin = {
  eid: string
  app: string | null
  space: string | null
  page?: Page
}

/** A page inside an app names that app's support team. A tool may name an
 * app for context when asking the platform itself for help. */
export let forApp = <T extends Origin>(t: T): t is T & {
  app: string
  space: string
  page: NonNullable<Origin['page']>
} => !!(t.page && t.app && t.space)

/** Reading a conversation (including by private receipt) grants no right to
 * answer as the app. The owner must still hold the seat in its space. */
export let canAnswer = async (
  t: Origin,
  person: string,
  role: (
    space: { eid: string },
    person: string,
  ) => Promise<string | null | undefined>,
): Promise<boolean> =>
  !!person && forApp(t) && await role({ eid: t.space }, person) == 'owner'

/** The app notice goes to the Operator once for each visitor message. Keep
 * the page image behind the thread's access check, including on redelivery. */
export let notice = (
  t: Origin & {
    words: string
    messages: { eid: string; from: string; words: string }[]
  },
  message: string,
  url: string,
): { app: string; space: string; key: string; words: string } | null => {
  if (!forApp(t)) return null
  let said = message == t.eid
    ? t.words
    : t.messages.find((m) => m.eid == message && m.from == 'person')?.words
  if (!said) return null
  return {
    app: t.app,
    space: t.space,
    key: `feedback|${message}`,
    words: `[Visitor feedback](${url})\n\n${said}`,
  }
}

/** What an authorized responder sees beside the visitor's words. */
export let pageLines = (
  page: Page,
  address: (path: string) => string,
): string[] => [
  `Page trail: ${JSON.stringify(page.trail)}`,
  ...page.screenshot ? [`Screenshot: ${address(page.screenshot)}`] : [],
]
