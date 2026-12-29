// Each land plays its two songs in turn, with quiet between them. Only one
// land owns the soundtrack; crossing a border fades it out before the next.
import { type Blend, blend } from './regions.ts'
import {
  type Catalog,
  catalog,
  type Row,
  SONGS,
  track,
} from './music_catalog.ts'
import type { Vec3 } from './play.ts'
import { type Clock, system } from '@yaks/fp'
import { type Song, song as streamSong } from '@yaks/stage/song'

let LOUD = 0.28
let QUIET = 8
let FADE = 0.7
let HOLD = 0.65
let muted = false

type Land = {
  id: string
  next: string | null
  loading: boolean
  source: string | null
  wait: (() => void) | null
  target: number
}

let ctx: AudioContext | null = null
let gain: GainNode | null = null
let player: Song | null = null
let clock: Clock = system
let current: Land | null = null
let change: (() => void) | null = null
let ducked = false
let at: Vec3 | null = null
let unavailable = new Set<string>()
let tracks: Catalog = {}
let watching: Promise<void> | null = null
let received = false
let songless = false

/** Accept subscription rows without interrupting a source already playing. */
export let accept = (rows: Row[]) => {
  received = true
  tracks = catalog(rows)
  // Rows that join to no song leave every land silent with nothing failing.
  if (rows.length && !Object.keys(tracks).length && !songless) {
    songless = true
    reportError(new Error(`Music: ${rows.length} rows name no song`))
  }
  if (at) update(at)
  if (current && !current.source && !current.wait) void song(current)
}

let watch = () => {
  if (received || watching) return
  watching = import(new URL('api/client.js', document.baseURI).href)
    // `ready` rejects when the store refuses the query.
    .then(({ subscribe }) => subscribe(SONGS, accept).ready)
    .catch((error) => {
      watching = null
      reportError(error)
    })
}

let song = async (land: Land) => {
  if (land.loading || land.source || current != land) return
  land.wait = null
  let songs = tracks[land.id] ?? []
  let selected = track(songs, land.next, unavailable)
  if (!selected?.sha) return
  let sha = selected.sha
  land.loading = true
  land.source = sha
  try {
    await player!.play(new URL(`api/blob/${sha}`, document.baseURI), () => {
      if (current != land || land.source != sha) return
      land.source = null
      let index = songs.findIndex((song) => song.id == selected.id)
      land.next = songs[(index + 1) % songs.length].id
      land.wait = clock.after(QUIET * 1000, () => void song(land))
    })
  } catch (error) {
    if (current != land) return
    player!.stop()
    land.source = null
    if (!unavailable.has(sha)) {
      unavailable.add(sha)
      reportError(error)
    }
  } finally {
    land.loading = false
    if (current == land && !land.source) {
      let next = track(tracks[land.id] ?? [], land.next, unavailable)
      if (next?.sha && next.sha != sha) void song(land)
    }
  }
}

let enter = (id: string) => {
  let land: Land = {
    id,
    next: null,
    loading: false,
    source: null,
    wait: null,
    target: -1,
  }
  current = land
  void song(land)
  return land
}

let fade = (land: Land, to: number) => {
  if (Math.abs(to - land.target) < 0.002) return
  land.target = to
  let p = gain!.gain, t = ctx!.currentTime
  p.cancelScheduledValues(t)
  p.setValueAtTime(p.value, t)
  p.linearRampToValueAtTime(to, t + FADE)
}

let leave = (land: Land) => {
  if (current == land) current = null
  land.wait?.()
  player!.stop()
  let t = ctx!.currentTime
  gain!.gain.cancelScheduledValues(t)
  gain!.gain.setValueAtTime(0, t)
}

// The nearest region has to lead clearly before taking the song. The ground
// can still blend evenly at a border without changing music every step.
export let heard = (b: Blend, playing: string | null, songs = tracks) =>
  playing == b.b && b.t < HOLD
    ? b.b
    : songs[b.a] || playing == b.a
    ? b.a
    : songs[b.b]
    ? b.b
    : null

let update = (pos: Vec3) => {
  at = pos
  if (!ctx) return
  let b = blend(pos[0], pos[2])
  let id = heard(b, current?.id ?? null)
  if (id == current?.id) {
    change?.()
    change = null
    if (current) fade(current, (muted ? 0 : LOUD) * (ducked ? 0.35 : 1))
    return
  }
  if (current) {
    if (!current.source) {
      leave(current)
      change?.()
      change = null
    } else if (change == null) {
      fade(current, 0)
      change = clock.after(FADE * 1000, () => {
        if (current) leave(current)
        change = null
        if (at) update(at)
      })
    }
  }
  if (!current && id) {
    let next = enter(id)
    fade(next, (muted ? 0 : LOUD) * (ducked ? 0.35 : 1))
  }
}

export let music = {
  get muted() {
    return muted
  },
  mute: (on: boolean) => {
    if (muted == on) return
    muted = on
    if (at) update(at)
  },
  duck: (voice: boolean) => {
    if (ducked == voice) return
    ducked = voice
    if (at) update(at)
  },
  /** Play into `into` on `c`, timing songs and fades on `time`. */
  start: (c: AudioContext, into: AudioNode, time: Clock = system) => {
    if (ctx) return
    ctx = c
    gain = c.createGain()
    gain.gain.value = 0
    gain.connect(into)
    player = streamSong(c, gain)
    clock = time
    watch()
    if (at) update(at)
  },
  wake: () => player?.wake(),
  at: update,
}
