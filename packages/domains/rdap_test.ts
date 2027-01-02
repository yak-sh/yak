import { equal, test } from '@yaks/testing'
import { rdap } from './rdap.ts'

let list = 'https://iana.test/dns.json'
let registry = rdap((url) =>
  Promise.resolve(
    url == list
      ? Response.json({
        services: [[['com', 'net'], ['https://registry.test/v1/']]],
      })
      : url == 'https://registry.test/v1/domain/ada.com'
      ? Response.json({
        nameservers: [{ ldhName: 'NS1.DNS.TEST' }, { ldhName: 'NS2.DNS.TEST' }],
        entities: [{
          roles: ['registrar'],
          vcardArray: ['vcard', [['version', {}, 'text', '4.0'], [
            'fn',
            {},
            'text',
            'Porkbun LLC',
          ]]],
        }],
      })
      : new Response(null, { status: 404 }),
  ), list)

test('a registry says which nameservers a domain has and who it is registered with', async () => {
  equal(await registry('Ada.com.'), {
    nameservers: ['ns1.dns.test', 'ns2.dns.test'],
    registrar: 'Porkbun LLC',
  })
})

test('a domain nobody registered, or an ending with no RDAP, answers nothing', async () => {
  equal(await registry('bea.com'), undefined)
  equal(await registry('ada.io'), undefined)
})
