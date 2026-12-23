import type { Listed } from '@yaks/model'

export const PROVIDER = 'vertex-ai'
export const NANO_BANANA = 'gemini-nano-banana-3'

/** The most pixels in a WIDTHxHEIGHT size asked of Nano Banana 3, which Google
 * gives as a total area of 2048x2048, about 4.2 MP:
 * https://docs.cloud.google.com/gemini/platform/models/capabilities/gemini-image-generation-limitations
 * Our own drawings on 2026-12-23 suggest each side is counted rounded up to a
 * multiple of 32: 2048x2048 and 1792x2336 were drawn, the smaller 1808x2288
 * refused. */
export const NANO_BANANA_PIXELS = 2048 * 2048

export const IMAGE_OUTPUT_PRICE = 30

/** Dollars per second of Veo video by resolution, with its audio and silent,
 * the first resolution its default.
 * https://cloud.google.com/vertex-ai/generative-ai/pricing#veo */
export let veoRates: Record<
  string,
  Record<string, { audio: number; silent: number }>
> = {
  'veo-3.1-generate-001': {
    '720p': { audio: 0.40, silent: 0.20 },
    '1080p': { audio: 0.40, silent: 0.20 },
    '4k': { audio: 0.60, silent: 0.40 },
  },
  'veo-3.1-fast-generate-001': {
    '720p': { audio: 0.10, silent: 0.08 },
    '1080p': { audio: 0.12, silent: 0.10 },
    '4k': { audio: 0.30, silent: 0.25 },
  },
  'veo-3.1-lite-generate-001': {
    '720p': { audio: 0.05, silent: 0.03 },
    '1080p': { audio: 0.08, silent: 0.05 },
  },
}

/** Dollars per song of Lyria music.
 * https://cloud.google.com/vertex-ai/generative-ai/pricing */
export let lyriaRates: Record<string, number> = {
  'lyria-3-pro-preview': 0.08,
  'lyria-3-clip-preview': 0.04,
}

let lyria = (name: string, label: string): Listed => ({
  name,
  label,
  modalities: ['audio'],
  price: { input: 0, output: 0 },
})

let veo = (name: string, label: string): Listed => ({
  name,
  label,
  modalities: ['video'],
  price: {
    input: 0,
    output: 0,
    video_second: Object.values(veoRates[name])[0].audio,
  },
})

// Global Standard PayGo rates per million tokens.
// https://cloud.google.com/model-garden/pricing
export let catalogue = (now: number): Listed[] => [
  {
    name: 'gemini-4-carbon',
    label: 'Gemini 4 Carbon',
    context: 1_048_576,
    output: 65_536,
    grade: 'frontier',
    price: { input: 4.00, output: 20.00, cached: 0.20 },
  },
  {
    name: 'gemini-4-neon',
    label: 'Gemini 4 Neon',
    context: 1_048_576,
    output: 65_536,
    grade: 'strong',
    price: { input: 3.00, output: 15.00, cached: 0.15 },
  },
  {
    name: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    context: 1_048_576,
    output: 65_536,
    grade: 'mid',
    price: { input: 1.50, output: 7.50, cached: 0.15 },
  },
  {
    name: 'gemini-3.8-flash',
    label: 'Gemini 3.8 Flash',
    context: 1_048_576,
    output: 65_536,
    grade: 'mid',
    price: now < Date.UTC(2027, 0, 1)
      ? { input: 0.75, output: 3.75, cached: 0.075 }
      : { input: 1.50, output: 7.50, cached: 0.15 },
  },
  {
    name: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash-Lite',
    context: 1_048_576,
    output: 65_536,
    grade: 'small',
    price: { input: 0.30, output: 2.50, cached: 0.03 },
  },
  {
    name: NANO_BANANA,
    label: 'Gemini Nano Banana 3',
    context: 131_072,
    output: 65_536,
    modalities: ['image'],
    price: {
      input: 1.50,
      output: 7.50,
      cached: 0.15,
      image_output: IMAGE_OUTPUT_PRICE,
    },
  },
  veo('veo-3.1-generate-001', 'Veo 3.1'),
  veo('veo-3.1-fast-generate-001', 'Veo 3.1 Fast'),
  veo('veo-3.1-lite-generate-001', 'Veo 3.1 Lite'),
  lyria('lyria-3-pro-preview', 'Lyria 3 Pro'),
  lyria('lyria-3-clip-preview', 'Lyria 3 Clip'),
]

export const MAX_IMAGE = 14 * 1024 * 1024
export const MAX_PDF = 20 * 1024 * 1024

export let mediaLimits: Readonly<Record<string, number>> = {
  'image/jpeg': MAX_IMAGE,
  'image/png': MAX_IMAGE,
  'image/webp': MAX_IMAGE,
  'application/pdf': MAX_PDF,
}
