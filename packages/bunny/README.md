# @yaks/bunny

[Bunny DNS](https://bunny.net/docs/dns) as a provider of zones for
[@yaks/domains](../domains/README.md)' `./zone`, beside @yaks/cloudflare's.

`./zones` exports `provider({ key, nameservers, resolve })`, which fills the
`Zones` port. `key` is a Bunny API key with every DNS zone permission.
`nameservers` are the two names a domain's owner sets at their registrar: names
of the host's own, whose A and AAAA records are Bunny's nameserver addresses, so
the host can move to another provider without its customers changing anything.
`soa` is the contact address each zone gives, and `api` and `fetch` name a
stand-in.

What Bunny does that a caller would not guess, seen on its API on December 30,
2026:

- It says it has detected a zone's nameservers when nothing names them. Whether
  a domain has switched is therefore asked of DNS, through `resolve`, and where
  DNS does not name ours, of the domain's registry, through `registry`
  (@yaks/domains `./rdap`).
- It takes the same record twice and answers it twice, so a record is looked for
  before it is written.
- It keeps a TXT record's quotes as part of its text. They are taken off going
  in and put back coming out.
- It keeps a pending zone for good, and does not say whether a zone was ever in
  use, when its domain is registered or where. So `activated` is absent, and
  `registrar` is what the registry says while the domain has not switched.

An account holds 500 zones of 5,000 records each unless Bunny
[raises the limit](https://bunny.net/docs/dns/limits).
