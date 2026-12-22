// The refusal for an unknown model names only what a provider lists that an
// Operator chat can run (`chooser`'s `unknown`).
import { equal, ok, test } from '@yaks/testing'
import { chooser } from './operator-model.ts'

let none = () => Promise.resolve(undefined)

let refusalFor = (listed: unknown[]) =>
  chooser({
    models: { openai: { list: () => Promise.resolve(listed) } } as never,
    catalogued: none,
    listed: none,
    mine: 'x',
  }).unknown('gpt-missing', 'openai')

test('an unknown model names only the chat models its provider lists', async () => {
  let error = await refusalFor([
    { name: 'gpt-6.3-astra' },
    { name: 'tts-1' },
    { name: 'gpt-realtime-translate' },
    { name: 'gpt-image-2', modalities: ['image'] },
    { name: 'veo-3.1-generate-001', modalities: ['video'] },
    { name: 'o4-mini' },
  ])
  ok(error.message.includes('gpt-6.3-astra'))
  ok(error.message.includes('o4-mini'))
  ok(!error.message.includes('tts-1'))
  ok(!error.message.includes('realtime'))
  ok(!error.message.includes('gpt-image-2'))
  ok(!error.message.includes('veo-3.1'))
  equal(error.code, 'arguments')
})

test('a catalogue with no chat models says it lists none', async () => {
  let error = await refusalFor([{ name: 'tts-1' }])
  ok(!error.message.includes('tts-1'))
  ok(error.message.includes('no chat models'))
})
