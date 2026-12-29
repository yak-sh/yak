import { equal, test } from '@yaks/testing'
import { song } from './song.ts'

// A media element and context that record what a player asks of them.
let fixture = (refuse: () => string | undefined = () => undefined) => {
  let did: string[] = [], src = ''
  let el = {
    preload: '',
    onended: null as (() => void) | null,
    get src() {
      return src
    },
    set src(to: string) {
      src = to
      did.push(`src ${to}`)
    },
    play: () => {
      let name = refuse()
      did.push(name ?? 'play')
      return name
        ? Promise.reject(Object.assign(new Error(name), { name }))
        : Promise.resolve()
    },
    pause: () => {},
    load: () => void did.push('load'),
    removeAttribute: () => void (src = ''),
  }
  let node = {
    connect: () => void did.push('connect'),
    disconnect: () => void did.push('disconnect'),
  }
  let ctx = { createMediaElementSource: () => node }
  let player = song(
    ctx as unknown as AudioContext,
    {} as AudioNode,
    el as unknown as HTMLAudioElement,
  )
  return { did, el, player }
}

test('a song plays from its address and says once that it ended', async () => {
  let { did, el, player } = fixture(), ended = 0
  await player.play('/a.mp3', () => ended++)
  equal(did, ['connect', 'load', 'src /a.mp3', 'play'])
  let over = el.onended!
  over()
  equal(ended, 1)
  await player.play('/b.mp3')
  over()
  equal(ended, 1)
  player.dispose()
  equal([el.src, did.at(-1)], ['', 'disconnect'])
})

test('a song the browser holds back starts on the next press', async () => {
  let held = true
  let { did, player } = fixture(() => held ? 'NotAllowedError' : undefined)
  await player.play('/a.mp3')
  held = false
  player.wake()
  equal(did.slice(-2), ['NotAllowedError', 'play'])
  player.wake()
  equal(did.at(-2), 'NotAllowedError')
})

test('a song that cannot be decoded rejects, and one replaced does not', async () => {
  let { player } = fixture(() => 'NotSupportedError')
  let failed = await player.play('/a.mp3').catch((e) => e.name)
  equal(failed, 'NotSupportedError')
  let first = player.play('/a.mp3')
  player.stop()
  equal(await first, undefined)
})
