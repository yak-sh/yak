// What the chat page's script draws with, in the browser as `_talk.js`
// (yaks.app's assets.ts): its conversation, mounted over what the server drew
// (operator-talk-browser.ts), and the aside beside it, drawn as elements of the
// page's document for the parts of the page the script puts in place.
import { createElement as h, type ReactNode } from 'react'
import { fragment } from '@yaks/html/dom'
import './updates-browser.ts'
import { Aside, Glance, type HelperLine, Self, Work } from './operator-aside.ts'
import { Mark } from './work-standing.ts'

export { mountTalk } from './operator-conversation-browser.ts'
export { showError } from '@yaks/ui/ErrorNotice'
export { refreshing } from '@yaks/ux/refresh'
import { mountConnected as connected } from './connected-activity-browser.ts'
import { mountBrowserViewer } from './browser-viewer.ts'

export let mountConnected = (root: HTMLElement, person: string): () => void =>
  connected(root, person, { viewer: mountBrowserViewer })
export { rememberChat } from './operator-copy-browser.ts'
export { entryPresses } from './entry-actions-browser.ts'

// Its message box (operator-box-browser.ts), whose words are drafts bound here, in
// the same bundle, so a draft changed anywhere draws the box again.
export { mountAsk } from './operator-box-browser.ts'
export { browserDrafts } from '@yaks/draft/browser'
export { takeEarlyDraft } from './operator-early-draft.ts'

// The aside beside the lines, drawn the same way (operator-aside.ts).
export { long, ordered, showing } from './operator-aside.ts'

// What `node` draws, as one element of `doc`.
let one = (doc: Document, node: ReactNode) =>
  fragment(doc, node).firstElementChild as HTMLElement

/** The aside. */
export let asideDrawn = (doc: Document, aside: Aside, now = Date.now()) =>
  one(doc, h(Aside, { aside, now }))

/** The summary the bar's button to the aside wears. */
export let glanceDrawn = (doc: Document, aside: Aside) =>
  one(doc, h(Glance, { aside }))

/** A helper's row, as every place on the page draws it: with `fold` as the
 * Helpers box does, its fold `open` or not. */
export let helperDrawn = (
  doc: Document,
  helper: HelperLine,
  now = Date.now(),
  fold = false,
  open = false,
) => one(doc, h(Work, { work: helper, now, fold, open }))

/** A helper's own row on its own page (operator-aside.ts `Self`). */
export let selfDrawn = (doc: Document, helper: HelperLine, now = Date.now()) =>
  one(doc, h(Self, { self: helper, now }))

/** How a piece of work stands, as the pip beside its title. */
export let markDrawn = (doc: Document, standing: HelperLine['standing']) =>
  one(doc, h(Mark, { standing }))

// Its times said in the reader's clock and zone (dates.ts).
export { dates } from './dates.ts'

export { menus, tips } from '@yaks/ui/parts'
export { afterPaint, leaving } from '@yaks/ui/navigate'
export { sleep } from '@yaks/fp'

// The page's store, asked through @yaks/api (yaks.app's operator-api.ts), and the
// person's drafts and conversation in it, kept in the page graph, what the
// page does with its conversation's row, and its reads of it.
export { operatorScreen } from './screen-browser.ts'
export { operatorAt } from './operator-api-page.ts'
export { keptOffline, pageDrafts } from './operator-drafts-browser.ts'
export { pageTalk } from './operator-talk-browser.ts'
export { readConversation } from './operator-read-browser.ts'
export { operatorReading, readingOf } from './operator-reading.ts'
export { approvalPress, pressedOf } from './operator-press.ts'
export { confirmedOf, contactConfirm } from './operator-consent.ts'
export { actedOf, updateAct } from './updates-act.ts'
export { operatorRetry } from './operator-retry.ts'
export { operatorStop } from './operator-stop.ts'
export { heed, rereading } from './operator-talk.ts'

export { keepTurn, takeTurn, turnClock } from './operator-timing-browser.ts'

export { pageGo } from './operator-go-browser.ts'
