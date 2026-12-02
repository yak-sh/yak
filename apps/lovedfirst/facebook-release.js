import manifest from './facebook-vocab.json' with { type: 'json' }

export let facebookVocab = (vocab, website) => {
  let $defs = { ...vocab.$defs }
  for (let [name, extension] of Object.entries(manifest.extensions)) {
    let current = $defs[name]
    $defs[name] = {
      ...current,
      ...extension,
      properties: {
        ...current?.properties,
        ...extension.properties,
      },
    }
  }
  for (let [name, word] of Object.entries(manifest.definitions)) {
    if (website || (!word.tool && !word.rule)) $defs[name] = word
  }
  return { ...vocab, $defs }
}
