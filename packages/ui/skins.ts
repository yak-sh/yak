/** Pick a skin without importing its colours, drawing code or stylesheets.
 * The first entry is the default, including for a retired preference. */
type Choice = { name: string }

export let skinChoice = <T extends readonly [Choice, ...Choice[]]>(
  choices: T,
  name?: string | null,
): T[number] => choices.find((choice) => choice.name === name) ?? choices[0]

/** A different sheet now draws this document. */
export let SKIN_CHANGE = 'yak-skin-change'

/** Change the active stylesheet in place, preserving cascade order and
 * unrelated styles. The server links just the initial choice and supplies a
 * name-to-URL map on that link for subsequent changes. */
export let wearSkin = (name: string, doc: Document = document): void => {
  let link = doc.querySelector<HTMLLinkElement>(
    'link[rel=stylesheet][data-skins]',
  )
  if (!link) return
  let urls = JSON.parse(link.dataset.skins!)
  if (Object.hasOwn(urls, name) && link.getAttribute('href') !== urls[name]) {
    link.href = urls[name]
    if (doc.defaultView) {
      doc.dispatchEvent(new doc.defaultView.Event(SKIN_CHANGE))
    }
  }
}
