// A long recording played as it arrives. Decoded whole, as a clip is
// (samples.ts), three minutes of stereo is about 65 MB of samples, which a
// small phone does not have to spare; a media element holds only the part it
// is playing. Its sound goes through the audio graph like any other voice, so
// a bus, a fade or a duck reaches it.

/** One song at a time, streamed from its address. */
export type Song = {
  /** Play the song at `url` from its start in place of any other, and call
   * `ended` once if it reaches its end. Rejects when it can't be loaded or
   * decoded. Where the browser wants a press first, the song waits for
   * {@link Song.wake}. */
  play: (url: string | URL, ended?: () => void) => Promise<void>
  stop: () => void
  /** Call from a press's own handler. iOS lets an element sound only once a
   * press has reached that element. */
  wake: () => void
  dispose: () => void
}

/** A player of songs into `into`.
 *
 * ```ts ignore
 * // Needs Web Audio.
 * let music = song(ctx, gain)
 * addEventListener('click', music.wake)
 * await music.play('./api/blob/<sha>', () => console.log('over'))
 * ```
 */
export let song = (
  ctx: AudioContext,
  into: AudioNode,
  el: HTMLAudioElement = new Audio(),
): Song => {
  let node = ctx.createMediaElementSource(el)
  node.connect(into)
  el.preload = 'auto'
  let turn = 0, held = false
  let start = async (mine: number) => {
    held = false
    try {
      await el.play()
    } catch (error) {
      // Another song took its place, or it was stopped.
      if (mine != turn) return
      if ((error as Error).name != 'NotAllowedError') throw error
      held = true
    }
  }
  let stop = () => {
    turn++
    held = false
    el.onended = null
    el.pause()
    // Lets go of what was loaded.
    el.removeAttribute('src')
    el.load()
  }
  return {
    play: (url, ended) => {
      stop()
      let mine = turn
      el.onended = () => {
        if (mine == turn) ended?.()
      }
      el.src = String(url)
      return start(mine)
    },
    stop,
    wake: () => {
      if (held) void start(turn).catch(reportError)
      // A finger's touch is no press until it lifts, so each one tries.
      else if (!el.src) el.load()
    },
    dispose: () => {
      stop()
      node.disconnect()
    },
  }
}
