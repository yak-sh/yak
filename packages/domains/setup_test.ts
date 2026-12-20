import { equal, test } from '@yaks/testing'
import { purposeOf } from './setup.ts'

test('each record says what it is for, in one plain sentence', () => {
  equal(
    purposeOf('yaks.app', 'www.ada.com', 'CNAME'),
    'Makes www.ada.com show your yaks.app site.',
  )
  equal(
    purposeOf('yaks.app', 'ada.com', 'CNAME'),
    'Makes ada.com show your yaks.app site.',
  )
  equal(
    purposeOf('yaks.app', 'www.ada.com', 'TXT'),
    'Lets yaks.app confirm that you control www.ada.com.',
  )
})
