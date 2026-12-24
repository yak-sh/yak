import { equal, test } from '@yaks/testing'
import { appDoc, unmixed } from '../../workers/yak/vocab.ts'
import { invoke, parseTools } from '@yaks/tools/declared'
import { filed } from '@yaks/connector/app-mcp'
import printbound from './vocab.json' with { type: 'json' }
import crayonbloom from '../crayonbloom/vocab.json' with { type: 'json' }

let tools = parseTools(printbound)

test('prepare accepts one wraparound attachment alongside the interior images', async () => {
  let attachment = (name: string) => ({
    download_url: 'https://example.org/' + name,
    file_name: name,
  })
  let draft = await filed(tools.prepare, {
    images: [attachment('first.png')],
    wrap: attachment('garden.png'),
  }, (file) => Promise.resolve('uploaded-' + file.file_name))
  equal(draft, { images: ['uploaded-first.png'], wrap: 'uploaded-garden.png' })
})

test('released print services carry selected artwork options through declared commands', async () => {
  unmixed(appDoc(printbound))
  appDoc(crayonbloom)
  parseTools(crayonbloom)
  let selected = {
    title: 'My book',
    front_bleed: false,
    back_text: 'For my family',
  }
  let result = await invoke(tools.prepare, selected, {
    apply: () => {
      throw new Error('Unexpected graph write')
    },
    query: () => {
      throw new Error('Unexpected graph read')
    },
    worker: (path, args) => ({
      path,
      args,
      pricing: tools.prepare.service?.pricing,
    }),
  })
  equal(result.path, '/service/prepare')
  equal(result.args, selected)
  equal(typeof result.pricing, 'string')
})
