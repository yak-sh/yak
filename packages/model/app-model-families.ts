// The model names an app may use that follow a hosted family across releases,
// and what each family answers with.

// A model selector's provider, version pattern and output. The first group
// names the release. Apps can pin snapshots and specialized variants by exact
// name.
export const families = {
  astra: ['openai', /^gpt-(\d+(?:\.\d+)*)-astra$/, 'text'],
  sol: ['openai', /^gpt-(\d+(?:\.\d+)*)-sol$/, 'text'],
  terra: ['openai', /^gpt-(\d+(?:\.\d+)*)-terra$/, 'text'],
  luna: ['openai', /^gpt-(\d+(?:\.\d+)*)-luna$/, 'text'],
  'claude-opus': ['anthropic', /^claude-opus-(\d+(?:-\d{1,3})*)$/, 'text'],
  'claude-sonnet': ['anthropic', /^claude-sonnet-(\d+(?:-\d{1,3})*)$/, 'text'],
  'claude-haiku': ['anthropic', /^claude-haiku-(\d+(?:-\d{1,3})*)$/, 'text'],
  'claude-fable': ['anthropic', /^claude-fable-(\d+(?:-\d{1,3})*)$/, 'text'],
  gemini: [
    'vertex-ai',
    /^gemini-(\d+(?:\.\d+)*)(-flash-lite|-flash|-pro)?$/,
    'text',
  ],
  'gemini-carbon': ['vertex-ai', /^gemini-(\d+(?:\.\d+)*)-carbon$/, 'text'],
  'gemini-neon': ['vertex-ai', /^gemini-(\d+(?:\.\d+)*)-neon$/, 'text'],
  'gemini-hydrogen': [
    'vertex-ai',
    /^gemini-(\d+(?:\.\d+)*)-hydrogen$/,
    'text',
  ],
  'nano-banana': ['vertex-ai', /^gemini-nano-banana-(\d+(?:\.\d+)*)$/, 'image'],
  veo: ['vertex-ai', /^veo-(\d+(?:\.\d+)*)-generate-\d+$/, 'video'],
  'veo-fast': ['vertex-ai', /^veo-(\d+(?:\.\d+)*)-fast-generate-\d+$/, 'video'],
  'veo-lite': ['vertex-ai', /^veo-(\d+(?:\.\d+)*)-lite-generate-\d+$/, 'video'],
  'gpt-image': [
    'openai',
    /^gpt-image-(\d+(?:\.\d+)*)(-flare|-sunburst)?$/,
    'image',
  ],
} as const

/** What each family's releases answer with, by its name. */
export const modelOutputs: Record<string, readonly string[]> = Object
  .fromEntries(
    Object.entries(families).map(([name, [, , output]]) => [name, [output]]),
  )

/** Model names that follow a hosted model family across releases. */
export const modelFamilies: readonly ModelFamily[] = Object.freeze(
  Object.keys(families) as ModelFamily[],
)

export type ModelFamily = keyof typeof families
