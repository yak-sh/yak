// Hosted providers remain server-owned, alongside release start-up work.
import { modelDoc } from './vocab.ts'
import { pick, type VocabDoc } from '@yaks/vocab'
import modelsInstallJson from './models-install.vocab.json' with {
  type: 'json',
}
let providers = pick(modelDoc, ['provider', 'serves', 'price'])
export let docs: VocabDoc[] = [{
  ...providers,
  $defs: Object.fromEntries(
    Object.entries(providers.$defs ?? {}).map((
      [name, definition],
    ) => [name, { ...definition, wire: false }]),
  ),
}, modelsInstallJson as VocabDoc]
