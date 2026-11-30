import { bindFaceTagger } from '@yaks/ux/face-tagger'

let api = new URL('../api/', location.href)
let ready

export let showTags = async (root, photo) => {
  ready ??= import(new URL('client.js', api).href)
  let { default: store } = await ready
  return bindFaceTagger(root, {
    store,
    api,
    photo,
    people: 'guest',
    label: ({ guest }) =>
      [guest.first_name, guest.last_name].filter(Boolean).join(' '),
  })
}
