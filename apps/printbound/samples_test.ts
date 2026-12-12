import { equal, test } from '@yaks/testing'
import { samplePages } from './samples.ts'

test('the reader sees both pages and the invitation to change them', () => {
  let body = `How about this?

Page 2
“Where’s my mitten?”
Picture: Nell feels inside her pocket.

Page 3
“Achoo!”
Picture: A mouse pokes its nose out of a mitten.

Would Nell give the mouse a name?`
  equal(samplePages(body), [
    { text: 'How about this?' },
    {
      page: 2,
      words: '“Where’s my mitten?”',
      picture: 'Nell feels inside her pocket.',
    },
    {
      page: 3,
      words: '“Achoo!”',
      picture: 'A mouse pokes its nose out of a mitten.',
    },
    { text: 'Would Nell give the mouse a name?' },
  ])
})

test('incomplete pages stay readable as conversation', () => {
  let text = 'Page 33\nAchoo!\nPicture: Mouse\n\nPage 2\nThe mouse said…'
  equal(samplePages(text), [{ text }])
})

test('a revised page can have bold labels and paragraph breaks', () => {
  equal(
    samplePages('**Page 3**\r\n\r\nAchoo!\r\n\r\n**Picture:** A red mitten.'),
    [{ page: 3, words: 'Achoo!', picture: 'A red mitten.' }],
  )
})
