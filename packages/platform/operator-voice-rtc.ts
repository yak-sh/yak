// The browser's own connection to a talking model over WebRTC: its
// microphone, and its camera or screen while shared, go to the model, and
// the model's voice comes back. The call's socket carries everything else.
// https://developers.openai.com/api/docs/guides/voice-webrtc

/** A connection made from an offer, waiting for the call to answer it. */
export type Peer = {
  /** the offer the call is sent, to make the model's session from */
  offer: string
  /** the session's answer, which connects it */
  answered: (sdp: string) => Promise<void>
  /** what the model sees from now on: a camera's or a screen's track, or
   * null for nothing */
  share: (track: MediaStreamTrack | null) => Promise<void>
}

// The longest an offer waits for its candidates: what gathered by then is
// offered.
let GATHERING = 3000

/** A connection carrying `mic`, and a video track it can share later, that
 * plays the model's voice through `voice` and gives its stream to `heard`.
 * Aborting `signal` closes it. */
export let peer = async (
  mic: MediaStream,
  voice: HTMLAudioElement,
  signal: AbortSignal,
  heard?: (stream: MediaStream) => void,
): Promise<Peer> => {
  let pc = new RTCPeerConnection()
  signal.addEventListener('abort', () => pc.close(), { once: true })
  for (let track of mic.getAudioTracks()) pc.addTrack(track, mic)
  // Video is offered from the start, so the camera or screen can be shared
  // without another offer; nothing is sent until one is.
  let video = pc.addTransceiver('video', { direction: 'sendonly' })
  // The provider's events channel, made before the offer as it asks.
  pc.createDataChannel('oai-events')
  pc.addEventListener('track', ({ streams, track }) => {
    let stream = streams[0] ?? new MediaStream([track])
    voice.srcObject = stream
    void voice.play?.()?.catch(() => {})
    heard?.(stream)
  })
  await pc.setLocalDescription(await pc.createOffer())
  await new Promise<void>((resolve) => {
    let timer = setTimeout(resolve, GATHERING)
    let done = () => {
      if (pc.iceGatheringState != 'complete') return
      clearTimeout(timer)
      resolve()
    }
    pc.addEventListener('icegatheringstatechange', done)
    done()
  })
  return {
    offer: pc.localDescription!.sdp,
    answered: (sdp) => pc.setRemoteDescription({ type: 'answer', sdp }),
    share: (track) => video.sender.replaceTrack(track),
  }
}

/** How loud `stream` is now, from 0 to 1, read through `context`. */
export let loudness = (
  context: AudioContext,
  stream: MediaStream,
): () => number => {
  let analyser = context.createAnalyser()
  analyser.fftSize = 512
  context.createMediaStreamSource(stream).connect(analyser)
  let data = new Float32Array(analyser.fftSize)
  return () => {
    analyser.getFloatTimeDomainData(data)
    let sum = 0
    for (let sample of data) sum += sample * sample
    return Math.min(1, Math.sqrt(sum / data.length) * 5)
  }
}
