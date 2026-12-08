import { equal, match, test } from '@yaks/testing'
import { manifest } from './manifest.ts'

test("the manifest reaches its host and the host's spaces, and asks for the rest", () => {
  let m = manifest({
    name: 'yak.sh',
    origin: 'https://yak.sh',
    socket: 'wss://yak.sh/{space}/browser',
  })
  equal(m.host_permissions, ['https://yak.sh/*', 'https://*.yak.sh/*'])
  equal(m.optional_host_permissions, ['*://*/*'])
  match(m, { manifest_version: 3, name: 'yak.sh' })
  // Its button opens the side panel, so it has no popup.
  equal(m.side_panel, { default_path: 'panel.html' })
  equal('default_popup' in m.action, false)
  equal(m.permissions.includes('sidePanel'), true)
  match(m.version, /^\d+(\.\d+){0,3}$/)
})

test('the icons are named only when the host gives its mark', () => {
  let host = {
    name: 'x',
    origin: 'https://x.dev',
    socket: 'wss://x.dev/{space}',
  }
  equal(manifest(host).icons, undefined)
  let { icons, action } = manifest({ ...host, icon: 'mark.png' })
  equal(icons, {
    16: 'icon16.png',
    32: 'icon32.png',
    48: 'icon48.png',
    128: 'icon128.png',
  })
  equal(action.default_icon, icons)
})
