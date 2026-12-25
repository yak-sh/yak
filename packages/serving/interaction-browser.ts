// yaks.app's page script for interaction timing: @yaks/tracker's watcher under
// this platform's names for its pages and controls (./interaction.ts).
import { CHECK } from '@yaks/browser/checking'
import { watch } from '@yaks/tracker/interaction-browser'
import { loginForm, pageKind, reloadTarget, targetKind } from './interaction.ts'

watch({
  page: (url) => pageKind(url.pathname, url.searchParams.has('app')),
  target: targetKind,
  form: loginForm,
  explicit: (target) => target == 'home-background',
  reload: reloadTarget,
  check: CHECK,
})
