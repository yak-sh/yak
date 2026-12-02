// A signed-in page of yaks.app, kept by its service worker (/worker.js,
// ./service-worker.ts) so opening it again draws at once (@yaks/web/keep).
import { keep } from '@yaks/web/keep'
import { slideArrival } from '@yaks/ui/slide'
import { visibleOpening } from '@yaks/platform/open-script'
import { entityPopups } from '@yaks/ux/entity-popup-browser'

keep(
  globalThis as unknown as Parameters<typeof keep>[0],
  '/worker.js',
  visibleOpening,
)

entityPopups(document)

slideArrival(document, document.getElementById('app') ? '#app' : '#content')
