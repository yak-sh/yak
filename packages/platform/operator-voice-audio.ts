// Browser audio I/O. The call and its transcript are owned by the server.
import { base64, unbase64 } from '@yaks/speech'
import { VOICE_RATE } from './operator-voice.ts'

export let microphone = async (
  context: AudioContext,
  worklet: string,
  signal: AbortSignal,
  frame: (audio: string, level: number) => void,
): Promise<MediaStreamTrack> => {
  let stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
  })
  let stop = () => stream.getTracks().forEach((track) => track.stop())
  if (signal.aborted) stop()
  signal.throwIfAborted()
  signal.addEventListener('abort', stop, { once: true })
  await context.audioWorklet.addModule(worklet)
  signal.throwIfAborted()
  let source = context.createMediaStreamSource(stream)
  let input = new AudioWorkletNode(context, 'operator-mic', {
    numberOfOutputs: 1,
    channelCount: 1,
  })
  input.port.onmessage = ({ data }: MessageEvent<Int16Array<ArrayBuffer>>) => {
    if (signal.aborted) return
    let sum = 0
    for (let sample of data) sum += (sample / 32768) ** 2
    frame(
      base64(new Uint8Array(data.buffer)),
      Math.min(1, Math.sqrt(sum / data.length) * 5),
    )
  }
  source.connect(input).connect(context.destination)
  return stream.getAudioTracks()[0]
}

// How loud what reaches `analyser` is now, from 0 to 1.
let volume = (analyser: AnalyserNode): () => number => {
  analyser.fftSize = 512
  let data = new Float32Array(analyser.fftSize)
  return () => {
    analyser.getFloatTimeDomainData(data)
    let sum = 0
    for (let sample of data) sum += sample * sample
    return Math.min(1, Math.sqrt(sum / data.length) * 5)
  }
}

/** How loud `stream` is now, from 0 to 1, read through `context`. */
export let loudness = (
  context: AudioContext,
  stream: MediaStream,
): () => number => {
  let analyser = context.createAnalyser()
  context.createMediaStreamSource(stream).connect(analyser)
  return volume(analyser)
}

export let player = (
  context: AudioContext,
  speaking: (on: boolean) => void,
) => {
  let until = 0
  let sources = new Set<AudioBufferSourceNode>()
  let audible = new Set<AudioBufferSourceNode>()
  // All that plays goes through here, where its level is read.
  let out = context.createAnalyser()
  out.connect(context.destination)
  return {
    /** how loud what is playing is now, from 0 to 1 */
    level: volume(out),
    play: (audio: string) => {
      if (context.state != 'running') return
      let data = unbase64(audio)
      if (!data.length || data.length % 2) return
      let samples = new Int16Array(
        data.buffer,
        data.byteOffset,
        data.length / 2,
      )
      let buffer = context.createBuffer(1, samples.length, VOICE_RATE)
      let channel = buffer.getChannelData(0)
      let heard = false
      for (let [i, sample] of samples.entries()) {
        channel[i] = sample / 32768
        heard ||= Math.abs(sample) > 400
      }
      let source = context.createBufferSource()
      source.buffer = buffer
      source.connect(out)
      sources.add(source)
      source.onended = () => {
        sources.delete(source)
        if (audible.delete(source) && !audible.size) speaking(false)
      }
      // Drop stale queued audio after the device suspends or falls behind.
      until = Math.max(until, context.currentTime + .025)
      source.start(until)
      until += buffer.duration
      if (heard) audible.add(source), speaking(true)
    },
    clear: () => {
      for (let source of sources) source.stop()
      sources.clear()
      audible.clear()
      until = 0
      speaking(false)
    },
  }
}
