# Google auth test key

**TEST ONLY — never trusted anywhere.** `test-key.b64` is a published throwaway RSA key made for the connector
fixtures. No Google project, service account or system accepts it.

It is stored without its PEM header lines, and the service-account JSON key around it isn't stored at all, because
GitHub's secret scanning refuses either in a push. Each test suite builds the PEM and the JSON key at test time:
`../README.md` ("`google-auth/`") gives the recipe and the JWT these files must sign to.
