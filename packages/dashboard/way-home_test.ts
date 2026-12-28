import { equal, test } from '@yaks/testing'
import { FROM_HOME, fromHome } from './way-home.ts'

let win = (o: Record<string, unknown> = {}) => ({
  origin: 'https://ada.yaks.app',
  location: {
    origin: 'https://ada.yaks.app',
    pathname: '/menu/',
    assign: () => {},
  },
  navigator: { standalone: true },
  sessionStorage: { getItem: (k: string) => k == FROM_HOME ? '1' : null },
  ...o,
})

test('an app offers the Dashboard only in a home-screen window that opened it', () => {
  equal(fromHome(win()), true)
  equal(fromHome(win({ navigator: {} })), false)
  equal(
    fromHome(win({ navigator: {}, matchMedia: () => ({ matches: true }) })),
    true,
  )
  // Saved to the home screen by itself.
  equal(fromHome(win({ sessionStorage: { getItem: () => null } })), false)
  // The Dashboard itself.
  equal(
    fromHome(win({ location: { ...win().location, pathname: '/' } })),
    false,
  )
})

test('a sandboxed app reads where it was opened from', () => {
  let opened = (referrer: string) =>
    fromHome(Object.defineProperty(
      win({ origin: 'null', document: { referrer } }),
      'sessionStorage',
      {
        get: () => {
          throw new Error('no storage here')
        },
      },
    ))
  equal(opened('https://ada.yaks.app/'), true)
  equal(opened(''), false)
})
