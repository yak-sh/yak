// A visit's steps as a recording: Chrome's screencast (CDP
// `Page.startScreencast`) of the page from the moment its steps begin to the
// moment they end. Chrome sends a frame only when the page changes, so each
// frame is named for when it was shown, in ms from the first:
// `rec-000000.jpg`, `rec-000412.jpg`. A frame lasts until the next one, and
// the last until the recording's `ms`. A frame the same as the one before it
// is left out.
//
// Frames are handed on as they come and never gathered here: a minute of a 3D
// game is over 100 MB of them, more than a Worker may hold. Chrome waits for
// its frames to be acknowledged, so one is acknowledged only once it is sent.

import type { Session } from './visit.ts'

/** A recorded frame: its name and its JPEG, base64. */
export type Frame = { name: string; image: string }

/** The name a frame shown `ms` after the first is kept under. */
export let frameName = (ms: number) =>
  `rec-${String(Math.max(0, Math.round(ms))).padStart(6, '0')}.jpg`

/** When a frame named by {@link frameName} was shown, in ms, or null for a
 * name that is no frame's. */
export let frameAt = (name: string): number | null => {
  let m = /^rec-(\d+)\.jpg$/.exec(name.replace(/^.*\//, ''))
  return m ? Number(m[1]) : null
}

// A screencast frame as Chrome sends it: `timestamp` in seconds.
type Said = {
  data: string
  sessionId: number
  metadata: { timestamp?: number }
}

/** Start recording the page `cdp` belongs to, at most `width` × `height`,
 * handing each frame to `send` in order. The answer stops it, waits for the
 * frames still being sent, and gives how long it ran in ms from the first
 * frame. Frames are spaced by Chrome's own clock; the end is the last frame
 * plus the time since it arrived, on ours. */
export let recording = async (
  cdp: Session,
  { width, height }: { width: number; height: number },
  send: (frame: Frame) => Promise<void>,
  now: () => number = Date.now,
): Promise<() => Promise<number>> => {
  let first: number | null = null
  let last = { at: 0, heard: now() }
  let was = ''
  let stopped = false
  let failed: { error: unknown } | undefined
  let sending = Promise.resolve()
  cdp.on('Page.screencastFrame', ({ data, sessionId, metadata }: Said) => {
    if (stopped) return
    let heard = now()
    let shown = metadata.timestamp != null ? metadata.timestamp * 1000 : heard
    first ??= shown
    last = { at: Math.max(last.at, shown - first), heard }
    let fresh = data != was
    was = data
    let name = frameName(last.at)
    sending = sending.then(async () => {
      if (failed) return
      if (fresh) await send({ name, image: data })
      cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {})
    }).catch((error) => {
      failed ??= { error }
    })
  })
  await cdp.send('Page.startScreencast', {
    format: 'jpeg',
    quality: 85,
    maxWidth: width,
    maxHeight: height,
    everyNthFrame: 1,
  })
  return async () => {
    let ms = Math.round(last.at + now() - last.heard)
    stopped = true
    await cdp.send('Page.stopScreencast')
    await sending
    if (failed) throw failed.error
    return ms
  }
}
