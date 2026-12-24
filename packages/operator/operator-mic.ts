declare let sampleRate: number
declare class AudioWorkletProcessor {
  port: MessagePort
}
declare let registerProcessor: (
  name: string,
  processor: typeof AudioWorkletProcessor,
) => void

// Copy mono microphone samples to the call's wire at 24 kHz, one 40 ms frame
// at a time. The context may use the device's own rate, especially on iOS.
class Microphone extends AudioWorkletProcessor {
  frame = new Int16Array(960)
  used = 0
  phase = 0
  sum = 0
  count = 0
  process(inputs: Float32Array[][]) {
    let samples = inputs[0]?.[0]
    if (!samples) return true
    for (let sample of samples) {
      this.sum += sample
      this.count++
      this.phase += 24_000
      if (this.phase < sampleRate) continue
      this.phase -= sampleRate
      let next = Math.max(-1, Math.min(1, this.sum / this.count))
      this.frame[this.used++] = Math.round(next * 32767)
      this.sum = this.count = 0
      if (this.used == this.frame.length) {
        this.port.postMessage(this.frame, [this.frame.buffer])
        this.frame = new Int16Array(960)
        this.used = 0
      }
    }
    return true
  }
}

registerProcessor('operator-mic', Microphone)
