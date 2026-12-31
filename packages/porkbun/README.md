# @yaks/porkbun

[Porkbun](https://porkbun.com/api/json/v3/documentation) as a provider of zones
for [@yaks/domains](../domains/README.md)' `./zone`, in the account of the
person whose domain it is.

`./zones` exports `provider({ send, resolve })`, which fills the `Zones` port.
`send` sends a request with the account's credential on it, such as
@yaks/connections' `call`, so nothing here holds a key. `note` is what each
record written says of itself in Porkbun's own list, and `api` names a stand-in.

The zone is its owner's. `make` answers the one already there and `remove`
always throws: a caller takes out the records it wrote, with `unwrite`.

Beside the port it has `who()` (the account's username and what the key may do),
`domains()` (each domain, and whether its API Access switch is on) and
`point(domain, nameservers)`. A key needs `read` to look, `dns` to write records
and `domains` only for `point`. Nothing here buys, renews or transfers a domain.

What Porkbun does that a caller would not guess, seen in its sandbox on December
30, 2026:

- It lists its own nameservers among a domain's records, though its
  documentation says they are left out. `list` leaves them out.
- An `ALIAS` at the bare name sits beside MX, TXT and CAA records and refuses an
  address there, with `RECORD_CONFLICT`. The old one is removed first.
- An SRV record keeps its priority apart from its content.
- A TXT record's text is kept exactly as sent, quotes included.
- A domain whose API Access switch is off answers `API_ACCESS_DISABLED`.
