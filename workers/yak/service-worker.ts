// yaks.app's service worker, served as /worker.js: the notifications the
// site pushes (@yaks/push/worker), and its pages and files kept so opening
// one again draws at once (@yaks/web/worker), the page a notification opens
// kept as the push arrives, and the frame's shell drawn at once for every
// other page in it (@yaks/platform/routes `framed`), or the site's opening
// shell where neither comes in time. Signing out (`LOGOUT`),
// and the sign-in page, forget every kept page and each person's page graph
// (@yaks/dashboard/page-graph `pageDatabase`, said here as the name it is,
// since importing it would bring all it imports into the worker). An open it
// cannot get from the network is answered with yaks.app's page saying why
// (@yaks/web/opening), unless the server's own error page says so. Browsers
// that registered it as /push.js are given the same worker there.
import '@yaks/push/worker'
import { opens } from '@yaks/push/notice'
import { keeping, type Scope } from '@yaks/web/worker'
import { sidebarScript } from '@yaks/ux/sidebar'
import { sidecarFoldScript } from '@yaks/ux/sidecar-fold'
import { failurePage, OPENING, openingShell } from '@yaks/web/opening'
import { opening } from '@yaks/dashboard/opening'
import { OPEN_PATH } from '@yaks/timing/interaction'
import { openScript, plainAddress } from '@yaks/serving/open-script'
import { keptDraftScript } from '@yaks/operator/operator-early-draft'
import { keptLiftScript } from '@yaks/operator/operator-box-lift'
import { ADMIN, framed, LOGOUT } from '@yaks/platform/routes'

// @yaks/platform's page report door (workers/yak/page-report.ts `PATH`).
let BROKE = '/api/report'
let look = opening('/apple-touch-icon.png', BROKE)
let shell = openingShell(look)

keeping(globalThis as unknown as Scope, {
  forget: [LOGOUT, '/login'],
  named: '/_yak/',
  databases: 'yaks-page:',
  opens,
  address: plainAddress,
  shelled: framed,
  // A static navigation route checks the cache outside the fetch handler's
  // 250 ms online deadline. On iPhone, keep pictures but look them up there.
  staticPictures: !/\biPhone\b/.test(globalThis.navigator.userAgent),
  shellOnly: { [ADMIN]: shell },
  genericShell: shell,
  prepare: sidebarScript() + sidecarFoldScript(),
  opening: (source) =>
    `(${keptDraftScript()}, ${keptLiftScript()}, ${
      openScript(OPEN_PATH, source)
    })`,
  report: OPEN_PATH,
  broke: BROKE,
  failed: (why) => failurePage(look, why),
  drew: (html) => html.includes(OPENING),
})
