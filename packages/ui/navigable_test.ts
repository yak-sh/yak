import { equal, test } from '@yaks/testing'
import { navigable } from './navigable.ts'

// A browser's session history: entries with state and an address, a cursor
// Back and Forward move, popstate after each move.
let browser = (start = '/chat') => {
  let entries: { state: unknown; at: string }[] = [{ state: null, at: start }]
  let i = 0
  let listeners: (() => void)[] = []
  let parts = () => {
    let [path, hash] = entries[i].at.split('#')
    return { pathname: path, hash: hash ? '#' + hash : '' }
  }
  let move = (by: number) => {
    let next = i + by
    if (next < 0 || next >= entries.length) return
    i = next
    listeners.forEach((fn) => fn())
  }
  let win = {
    location: {
      get pathname() {
        return parts().pathname
      },
      search: '',
      get hash() {
        return parts().hash
      },
    },
    history: {
      get state() {
        return entries[i].state
      },
      pushState: (state: unknown, _: string, at = entries[i].at) => {
        entries = entries.slice(0, i + 1)
        entries.push({ state, at })
        i++
      },
      replaceState: (state: unknown, _: string, at = entries[i].at) => {
        entries[i] = { state, at }
      },
      back: () => move(-1),
      forward: () => move(1),
    },
    addEventListener: (_: string, fn: () => void) => listeners.push(fn),
    removeEventListener: () => {},
  } as unknown as Window
  return {
    win,
    at: () => entries[i].at,
    length: () => entries.length,
  }
}

let modal = (win: Window) => {
  let shown: string[] = []
  let nav = navigable(win, 'picture', {
    show: (v) => shown.push(v),
    hide: () => shown.push('-'),
  })
  return { nav, shown }
}

test('opening pushes one entry, Back closes, Forward reopens', () => {
  let { win, at, length } = browser()
  let { nav, shown } = modal(win)
  nav.opened('a.png')
  nav.opened('b.png')
  equal([at(), length()], ['/chat#picture=b.png', 2])
  win.history.back()
  equal([at(), shown], ['/chat', ['-']])
  win.history.forward()
  equal(shown, ['-', 'b.png'])
})

test('closing takes its entry back, and Forward never reopens it', async () => {
  let { win, at } = browser()
  let { nav, shown } = modal(win)
  nav.opened('a.png')
  await nav.closed()
  equal(at(), '/chat')
  win.history.forward()
  equal([at(), shown], ['/chat', []])
  // Opened again, it pushes once more rather than piling up.
  nav.opened('a.png')
  await nav.closed()
  equal(at(), '/chat')
})

test('a loaded address opens it, and closing replaces the address', async () => {
  let { win, at, length } = browser('/chat#picture=a.png')
  let { nav, shown } = modal(win)
  nav.start()
  equal(shown, ['a.png'])
  await nav.closed()
  equal([at(), length()], ['/chat', 1])
})
