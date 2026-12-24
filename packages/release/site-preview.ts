/** What app_set answers asked to open a preview to more than its space. */
export let HELD = (site: string): string =>
  `This app is a preview of ${site}, rebuilt from its address, and stays ` +
  'private until they show that site is theirs: connect its domain to this ' +
  'space (domain_attach at their current DNS provider, then ' +
  'domain_status until it is verified), which lifts the preview. Until then ' +
  'only the people of this space open it.'
