import { loadVocab } from '@yaks/vocab'

export let binaryVocab = loadVocab({
  $defs: {
    document: {
      component: true,
      type: 'object',
      properties: {
        bytes: { type: 'string', contentEncoding: 'base64' },
        title: { type: 'string' },
      },
    },
  },
})
