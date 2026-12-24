import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { embedChat } from './operator-chat-embed.ts'

test('a single module opens each chat where the page asked, with its own options', () => {
  let src = 'https://ada.yaks.app/recipes/api/operator-chat.js'
  let { document } = parseHTML(`<html><body>
    <main><script type="module" src="${src}"></script></main>
    <aside><script type="module" src="${src}" data-agent="Chef"
      data-share="#dish={eid}" data-instructions="Save a recipe."
      data-placeholder="What would you like?"></script></aside>
    <script type="module" src="./recipes.js"></script>
  </body></html>`)
  embedChat(
    document,
    src,
    '',
    (panel, { agent, share, instructions, placeholder }) => {
      panel.textContent = [
        agent ?? 'Operator',
        share,
        instructions,
        placeholder,
      ].filter(Boolean).join(' ')
    },
  )
  let chat = (where: string) =>
    document.querySelector(where)?.firstElementChild?.shadowRoot
      ?.lastElementChild?.textContent
  equal(chat('main'), 'Operator')
  equal(chat('aside'), 'Chef #dish={eid} Save a recipe. What would you like?')
  equal(document.querySelector('script')?.src, './recipes.js')
})
