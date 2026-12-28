// The words of this package a yaks.app store keeps, with the lines that
// describe its command groups (`nouns`), which the connector sends: `admin_budget` and
// `admin_fee` (./rates.ts), `public_work` titles the Operator store can keep,
// and the directory's `admin_action` records. A
// document of their own, so a Worker loads none of the box's commands;
// ./vocab.ts declares them with the rest.
import type { VocabDoc } from '@yaks/vocab'
import doc from './vocab/hosted.vocab.json' with { type: 'json' }

export let hostedDoc: VocabDoc = doc as VocabDoc

export let docs: VocabDoc[] = [hostedDoc]
