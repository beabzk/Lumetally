# Offline country database

`pnpm data:prepare` downloads the **server-country** MMDB from
[sapics/ip-location-db](https://github.com/sapics/ip-location-db), verifies its
published SHA-256 checksum, and records its source and download time.

The database is distributed under the [Open Data Commons Public Domain
Dedication and License v1.0](https://opendatacommons.org/licenses/pddl/1.0/).
It maps IPv4 and IPv6 ranges to estimated server countries. It is bundled into
Lumetally and queried locally; no destination addresses are sent to a geolocation API.

To refresh, remove `server-country.mmdb`, then run `pnpm data:prepare` and rebuild.

`region-names.json` is the shared English country/region label table used by
the interface and native search predicates. It was generated from Node's
`Intl.DisplayNames` region labels for the distributed `flag-icons` codes, with
`LAN` = Local Network and `ZZ` = Other. It contains no destination traffic.
