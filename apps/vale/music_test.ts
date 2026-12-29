// A region owns one song source at a time, including while the hero reverses
// course across a border.
import { clock, equal, test } from '@yaks/testing'
import { heard } from './music.ts'
import { catalog, type Row } from './music_catalog.ts'
import { seedThemes } from './themes_fixture.ts'

let hashes = {
  mossvale: ['moss-1', 'moss-2'],
  birchmere: ['birch-1', 'birch-2'],
}
let rows = (): Row[] =>
  Object.entries(hashes).flatMap(([land, clips]) => [
    { entity: { eid: land }, theme_design: { land } },
    ...clips.flatMap((sha, i) => [
      { entity: { eid: `${land}-${i}` }, song: { land, theme: `${i}` } },
      {
        entity: { eid: `build-${sha}` },
        build: { for: `${land}-${i}`, variant: 'main' },
      },
      {
        entity: { eid: `output-${sha}` },
        built: {
          build: `build-${sha}`,
          artifact: sha,
          current: true,
        },
      },
      {
        entity: { eid: sha },
        artifact: { address: sha, media_type: 'audio/mpeg' },
      },
    ]),
  ])

let page = (name: string) => {
  let url = new URL('./music.ts', import.meta.url)
  url.searchParams.set('test', `${import.meta.url}#${name}`)
  return import(url.href) as Promise<typeof import('./music.ts')>
}

test('a border holds the playing region until its neighbor leads', () => {
  let songs = catalog(rows())
  let edge = { a: 'birchmere', b: 'mossvale', t: 0.55 }
  equal(heard(edge, 'mossvale', songs), 'mossvale')
  equal(heard(edge, 'birchmere', songs), 'birchmere')
  equal(heard({ ...edge, t: 0.8 }, 'mossvale', songs), 'birchmere')
})

// A page whose one media element records each song that sounds. `load` says
// how an address answers: it plays, fails, or is still arriving.
let speaker = (load: (sha: string) => 'plays' | 'fails' | 'arriving') => {
  let requests: string[] = [], plays: string[] = [], failures: unknown[] = []
  let playing = false
  let abort: (() => void) | null = null
  let el = {
    preload: '',
    src: '',
    onended: null as (() => void) | null,
    play: () => {
      equal(playing, false)
      let sha = el.src.split('/').at(-1)!
      requests.push(sha)
      let answer = load(sha)
      if (answer == 'fails') {
        return Promise.reject(new DOMException(sha, 'NotSupportedError'))
      }
      if (answer == 'arriving') {
        return new Promise<void>((_, reject) => {
          abort = () => reject(new DOMException(sha, 'AbortError'))
        })
      }
      plays.push(sha)
      playing = true
      return Promise.resolve()
    },
    pause: () => void (playing = false),
    // Loading again aborts a play still waiting for its song.
    load: () => {
      abort?.()
      abort = null
    },
    removeAttribute: () => void (el.src = ''),
  }
  let param = () => ({
    value: 0,
    cancelScheduledValues() {},
    setValueAtTime() {},
    linearRampToValueAtTime() {},
  })
  let node = () => ({ gain: param(), connect() {}, disconnect() {} })
  let globals = {
    document: { baseURI: 'https://yourname.yaks.app/vale/' },
    Audio: function () {
      return el
    },
    reportError: (error: unknown) => void failures.push(error),
  }
  let was = Object.keys(globals).map((name) =>
    [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const
  )
  for (let [name, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, name, { configurable: true, value })
  }
  return {
    requests,
    plays,
    failures,
    ctx: {
      currentTime: 0,
      createGain: node,
      createMediaElementSource: node,
    } as unknown as AudioContext,
    playing: () => playing,
    end: () => {
      playing = false
      el.onended?.()
    },
    [Symbol.dispose]: () => {
      for (let [name, before] of was) {
        if (before) Object.defineProperty(globalThis, name, before)
        else Reflect.deleteProperty(globalThis, name)
      }
    },
  }
}

let mossvale: [number, number, number] = [128, 0, 128]
let birchmere: [number, number, number] = [-128, 0, 128]

test('region music finishes one source before starting another', async () => {
  let time = clock()
  seedThemes()
  let { accept, music } = await page('region')
  let arriving = ''
  using out = speaker((sha) => sha == arriving ? 'arriving' : 'plays')
  let heard = ['moss-1']
  accept([])
  music.at(mossvale)
  music.start(out.ctx, {} as AudioNode, time)
  await time.advance(0)
  equal(out.playing(), false)
  accept(rows().filter((row) => row.entity.eid != hashes.mossvale[0]))
  await time.advance(0)
  equal(out.playing(), false)
  accept(rows())
  await time.advance(0)
  equal(out.playing(), true)

  accept([])
  await time.advance(0)
  equal(out.playing(), true)
  accept(rows())
  await time.advance(0)
  equal(out.plays, heard)

  // Turning back before the fade ends keeps the song.
  music.at(birchmere)
  await time.advance(300)
  music.at(mossvale)
  await time.advance(1000)
  equal(out.playing(), true)
  equal(out.plays, heard)

  music.at(birchmere)
  await time.advance(699)
  equal(out.plays, heard)
  await time.advance(1)
  await time.advance(0)
  heard.push('birch-1')
  equal(out.playing(), true)
  equal(out.plays, heard)

  music.at(mossvale)
  await time.advance(300)
  music.at(birchmere)
  await time.advance(1000)
  equal(out.playing(), true)
  equal(out.plays, heard)

  // A song still arriving when the hero leaves never sounds.
  arriving = hashes.mossvale[0]
  music.at(mossvale)
  await time.advance(700)
  await time.advance(0)
  equal(out.requests.at(-1), arriving)
  equal(out.playing(), false)
  music.at(birchmere)
  await time.advance(700)
  await time.advance(0)
  heard.push('birch-1')
  equal(out.playing(), true)
  equal(out.plays, heard)

  // Rebuilding while playing does not stop the source. Its next song waits
  // for current artifact data, then plays the replacement after the quiet.
  accept(rows().filter((row) => row.entity.eid != hashes.birchmere[1]))
  equal(out.playing(), true)
  out.end()
  await time.advance(8000)
  equal(out.plays, heard)
  let rebuilt = rows()
  rebuilt.find((row) => row.entity.eid == hashes.birchmere[1])!
    .artifact!.address = 'rebuilt-birch'
  accept(rebuilt)
  await time.advance(0)
  equal(out.playing(), true)
  equal(out.plays, [...heard, 'rebuilt-birch'])
  equal(out.failures, [])
})

test('unavailable songs are skipped and reported once for the page', async () => {
  let time = clock()
  seedThemes()
  // A fresh page owns its own music singleton and unavailable-song set.
  let { accept, music } = await page('unavailable')
  let good = hashes.mossvale[1]
  using out = speaker((sha) => sha == good ? 'plays' : 'fails')
  accept(rows())
  music.at(mossvale)
  music.start(out.ctx, {} as AudioNode, time)
  await time.advance(0)
  equal(out.requests, hashes.mossvale)
  equal(out.failures.length, 1)
  equal(out.plays, [good])

  out.end()
  await time.advance(7999)
  equal(out.plays, [good])
  await time.advance(1)
  await time.advance(0)
  equal(out.requests, [...hashes.mossvale, good])
  equal(out.failures.length, 1)
  equal(out.plays, [good, good])

  music.at(birchmere)
  await time.advance(700)
  await time.advance(0)
  let tried = [...hashes.mossvale, good, ...hashes.birchmere]
  equal(out.requests, tried)
  equal(out.failures.length, 3)
  equal(out.playing(), false)
  await time.advance(60000)
  music.at(birchmere)
  equal(out.requests, tried)

  music.at(mossvale)
  await time.advance(0)
  equal(out.plays, [good, good, good])
  music.at(birchmere)
  await time.advance(60700)
  equal(out.requests, [...tried, good])
  equal(out.failures.length, 3)
  equal(out.playing(), false)
})
