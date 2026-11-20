# Golden test fixtures

Drop real MS Project programs here, exported via **File → Save As → XML Format**:

1. A typical XBURO consultant/design program.
2. A contractor construction program with summary tasks, SS/FF links, lags, at least one constraint, and calendar exceptions.
3. One with progress entered (status date, actuals, % complete).

`*.xml` files in this folder are git-ignored (they carry client data) and picked up automatically by `src/scheduling/__tests__/golden.test.js` — run `npm run test` after adding one. With none present, the golden tests skip with a console notice rather than failing.
