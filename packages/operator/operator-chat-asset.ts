// A plain HTML page can load the same chat without installing the kit.
// Scope its stock styles to the embed so they leave the page alone.
import { bundle } from '@yaks/cli/page'
import { compactStyle } from '@yaks/esbuild/inline'
import { kit, linen, stylesheet } from '@yaks/ui'

let parts = [
  'base',
  'Surface',
  'Card',
  'Form',
  'Field',
  'Button',
  'Icon',
  'Drop',
  'Body',
  'Notice',
  'ErrorNotice',
  'Time',
  'Transcript',
  'Composer',
]

export let operatorChatScript = async (signal?: AbortSignal) => {
  let css = await stylesheet({
    kits: { base: Object.fromEntries(parts.map((name) => [name, kit[name]])) },
    theme: linen,
  })
  let scoped = compactStyle(
    css.replaceAll(':root', ':host') +
      ':host { display: block; min-width: 0; font: var(--size)/1.5 var(--font); color: var(--text) }',
  )
  return bundle({
    at: new URL(import.meta.url),
    code: `import { embedChat } from './operator-chat-embed.ts'
      embedChat(document, import.meta.url, ${JSON.stringify(scoped)})`,
  }, signal)
}
