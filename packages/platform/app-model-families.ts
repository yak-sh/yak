// A model selector's provider and version pattern. The first group names the
// release. Apps can pin snapshots and specialized variants by exact name.
export const families = {
  astra: ['openai', /^gpt-(\d+(?:\.\d+)*)-astra$/],
  sol: ['openai', /^gpt-(\d+(?:\.\d+)*)-sol$/],
  'claude-opus': ['anthropic', /^claude-opus-(\d+(?:-\d{1,3})*)$/],
  'claude-sonnet': ['anthropic', /^claude-sonnet-(\d+(?:-\d{1,3})*)$/],
  'claude-fable': ['anthropic', /^claude-fable-(\d+(?:-\d{1,3})*)$/],
  gemini: ['vertex-ai', /^gemini-(\d+(?:\.\d+)*)(-flash-lite|-flash|-pro)?$/],
  'nano-banana': ['vertex-ai', /^gemini-nano-banana-(\d+(?:\.\d+)*)$/],
  'gpt-image': ['openai', /^gpt-image-(\d+(?:\.\d+)*)(-flare|-sunburst)?$/],
} as const

export type ModelFamily = keyof typeof families

/** Model names that follow a hosted model family across releases. */
export const modelFamilies: readonly ModelFamily[] = Object.freeze(
  Object.keys(families) as ModelFamily[],
)
