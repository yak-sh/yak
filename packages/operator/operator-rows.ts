// What the chat page's script draws with, in the browser as `_talk.js`
// (yaks.app's assets.ts): its conversation, mounted over what the server drew
// (operator-talk-browser.ts), and the aside beside it, drawn as elements of the
// page's document for the parts of the page the script puts in place.
import './updates-browser.ts'

export { mountTalk } from './operator-conversation-browser.ts'
export { showError } from '@yaks/ui/ErrorNotice'
export { refreshing } from '@yaks/ux/refresh'
import { mountConnected as connected } from '@yaks/connector/connected-activity-browser'
import { mountBrowserViewer } from '@yaks/platform/browser-viewer'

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
export { long, showing } from './operator-aside.ts'

export { mountAside } from './operator-aside-browser.ts'

// Its times said in the reader's clock and zone (dates.ts).
export { dates } from '@yaks/platform/dates'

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
export { actedOf, updateAct } from '@yaks/platform/updates-act'
export { operatorRetry } from './operator-retry.ts'
export { operatorStop } from './operator-stop.ts'
export { heed, rereading } from './operator-talk.ts'

export { takeTurn, turnClock } from './operator-timing-browser.ts'
export { keepTurn } from '@yaks/platform/turn-carry'

export { pageGo } from './operator-go-browser.ts'
