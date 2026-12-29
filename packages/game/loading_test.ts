import { equal, test } from '@yaks/testing'
import { loading } from './loading.ts'

// One browser's storage, and each open of the game in it.
let browser = () => {
  let kept = new Map<string, string>()
  let open = (name = 'vale') => {
    let at = 0, said: unknown[][] = [], beat = () => {}
    let page = new EventTarget()
    let doc = Object.assign(new EventTarget(), { hidden: false })
    let playable = loading({
      name,
      say: (...all) => said.push(all),
      store: () => ({
        getItem: (k) => kept.get(k) ?? null,
        setItem: (k, v) => void kept.set(k, v),
        removeItem: (k) => void kept.delete(k),
      }),
      now: () => at,
      each: (does) => {
        beat = does
        return () => beat = () => {}
      },
      page,
      doc,
    })
    return {
      said,
      playable,
      after: (seconds: number) => {
        at += seconds * 1000
        beat()
      },
      leave: () => page.dispatchEvent(new Event('pagehide')),
      hide: () => {
        doc.hidden = true
        doc.dispatchEvent(new Event('visibilitychange'))
      },
    }
  }
  return open
}

test('a page that died as it loaded is said once, by the next open of that game', () => {
  let open = browser()
  open().after(18)
  equal(open('chess').said, [])
  let next = open()
  equal(next.said, [['died', 18]])
  next.after(12.34)
  next.playable()
  next.playable()
  next.after(5)
  equal(next.said, [['died', 18], ['ready', 12.3]])
  equal(open().said, [])
})

test('a page left or hidden while it loads did not die', () => {
  let open = browser(), left = open()
  left.after(3)
  left.leave()
  equal(open().said, [])
  let other = browser(), hidden = other()
  hidden.after(3)
  hidden.hide()
  hidden.after(3)
  equal(other().said, [])
})

test('a browser that refuses storage still says when the game is ready', () => {
  let said: unknown[][] = []
  loading({
    name: 'vale',
    say: (...all) => said.push(all),
    store: () => {
      throw new Error('refused')
    },
    now: () => 0,
    each: () => () => {},
    page: new EventTarget(),
    doc: Object.assign(new EventTarget(), { hidden: false }),
  })()
  equal(said, [['ready', 0]])
})
