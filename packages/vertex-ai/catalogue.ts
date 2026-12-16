import type { Listed } from '@yaks/model'

export const PROVIDER = 'vertex-ai'
export const NANO_BANANA = 'gemini-nano-banana-3'

export const IMAGE_OUTPUT_PRICE = 30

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
]

export const MAX_IMAGE = 14 * 1024 * 1024
export const MAX_PDF = 20 * 1024 * 1024

export let mediaLimits: Readonly<Record<string, number>> = {
  'image/jpeg': MAX_IMAGE,
  'image/png': MAX_IMAGE,
  'image/webp': MAX_IMAGE,
  'application/pdf': MAX_PDF,
}
