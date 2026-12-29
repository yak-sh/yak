import { equal, test } from '@yaks/testing'
import type { VocabDoc } from '@yaks/vocab'
import { shared } from './shared.ts'

test('words a later script brings come with what extends them', () => {
  let url = 'https://extends.example'
  let note = { component: true, sync: 'none', properties: {} }
  let shelf = { component: true, sync: 'none', properties: {} }
  let more = {
    component: true,
    extends: true,
    properties: { spine: { type: 'string' } },
  }
  let page = shared(url, [{ $defs: { note } }] as VocabDoc[], {
    vault: false,
    wireVault: false,
  })
  let words = [{ $defs: { shelf } }, { $defs: { shelf: more } }] as VocabDoc[]
  let grown = shared(url, words)
  // and again, as each script on a page brings the same words
  shared(url, words)
  equal(grown === page, true)
  equal(grown.watch('.shelf.spine=a').value, [])
  page.close()
})
