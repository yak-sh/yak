import { h, render } from 'preact'
import { showError } from '@yaks/ui/parts'
import { Failed, start } from './chat-view.ts'

let root = document.querySelector<HTMLElement>('#chat')!
let base = root.dataset.base!
try {
  let { recovery } = await import(new URL('./recovery.js', base).href)
  let { desk } = await recovery(async (name: string, value?: object) => {
    let answer = await fetch(
      base + 'studio/' + name,
      value && {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(value),
      },
    )
    if (!answer.ok) throw new Error('Couldn’t keep your draft.')
    return await answer.json()
  }, () => {
    showError(
      root.querySelector('[data-draft-error]'),
      'We couldn’t save your unsent words. Keep this page open.',
    )
  })
  await start(root, {
    base,
    drafts: desk,
    url: new URL(location.href),
    remember: (url) => history.replaceState(null, '', url),
    go: (url) => location.assign(url),
    fetch,
  })
} catch {
  root.replaceChildren()
  render(h(Failed, { base }), root)
}
