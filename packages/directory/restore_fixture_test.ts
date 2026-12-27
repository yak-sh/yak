// Vocabulary shared by the scrub and physical recovery fixtures.
import { docs as connections } from '@yaks/connections/vocab'
import { docs as docs_ } from '@yaks/doc/vocab'
import { domainsDoc } from '@yaks/domains/vocab'
import { draftDoc } from '@yaks/draft/vocab'
import { edgeDoc, edgeKeywords } from '@yaks/edge/vocab'
import { effectDoc } from '@yaks/effects'
import { gitDoc } from '@yaks/git/vocab'
import { attributionDoc, docs as identity } from '@yaks/identity/vocab'
import { keyDoc, keyKeywords } from '@yaks/key/vocab'
import { kernelDoc, spineDoc } from '@yaks/kernel/vocab'
import { mcpDoc } from '@yaks/mcp-client/vocab'
import { docs as personaDocs } from '@yaks/persona/vocab'
import { phoneDoc } from '@yaks/phone/vocab'
import { platformDoc } from '@yaks/platform/vocab'
import { provenanceDoc } from '@yaks/provenance/vocab'
import { toolsDoc } from '@yaks/tools/vocab'
import { wakeDoc } from '@yaks/wake/vocab'
import { secretsDoc } from '@yaks/secrets/vocab'
import { loadVocab, pick, type VocabDoc } from '@yaks/vocab'
import { docs as directoryDocs } from './directory-vocab.ts'

// Each word once: the directory's own reading of a shared one wins, and one
// that only extends a word leaves its base to be declared.
let once = (docs: VocabDoc[]) => {
  let seen = new Set<string>()
  return docs.map((doc) => {
    let names = Object.keys(doc.$defs ?? {}).filter((n) => !seen.has(n))
    for (let name of names) {
      if (!doc.$defs![name].extends) seen.add(name)
    }
    return pick(doc, names)
  })
}
let personaDoc = personaDocs.find((d) => d.$defs?.person)!
export let vocab: ReturnType<typeof loadVocab> = loadVocab(
  once([
    spineDoc,
    ...directoryDocs,
    platformDoc,
    pick(personaDoc, ['person']),
    edgeDoc,
    domainsDoc,
    phoneDoc,
    secretsDoc,
    ...connections,
    mcpDoc,
    gitDoc,
    keyDoc,
    attributionDoc,
    ...identity.filter((d) => d.$defs?.signin_email),
    draftDoc,
    ...docs_,
    provenanceDoc,
    effectDoc,
    pick(kernelDoc, ['interrupted', 'cancelled']),
    toolsDoc,
    wakeDoc,
  ]),
  [edgeKeywords, keyKeywords],
)

// The directory and the object index have distinct vocabularies. In the
// index, parent is Git's edge, not any directory word of the same name.
export let gitVocab: ReturnType<typeof loadVocab> = loadVocab(
  once([
    gitDoc,
    spineDoc,
    edgeDoc,
    keyDoc,
    provenanceDoc,
    attributionDoc,
  ]),
  [edgeKeywords, keyKeywords],
)
