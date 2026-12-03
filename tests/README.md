# Testing

Use Node.js 24. Install dependencies and the Chromium test browser, then run all checks:

```sh
npm ci
npx playwright install --with-deps --only-shell chromium
npm run check
```

`npm run check` runs linting, TypeScript checks, the tests below, the full dependency security audit, certification packaging and a smoke test of the generated `.pbiviz`.

| Suite | Coverage |
| --- | --- |
| `npm run test:unit` | Layout alignment with missing stages; real SockJS connections exercising the development dependency security overrides. |
| `npm run test:browser` | Categorical and table conversion, pair parsing, totals, identities, invalid inputs, link limits, example CSV reconciliation, styles, palettes, formatting model, SVG geometry, labels, tooltips, selection, keyboard/context menus, read-only mode, high contrast, dragging, zooming and saved state. |
| `npm run test:package` | Builds the package, loads its actual JavaScript and CSS in Chromium, and checks rendering, values, formatting model, rendering events and absence of external requests. |

The browser suite compiles the production TypeScript with its real dependencies and styles. A small simulated Power BI host records selection, tooltip, rendering and persistence calls. Saved-property changes are applied on subsequent updates to exercise formatting synchronisation.

Chromium collects V8 coverage, mapped back to the TypeScript sources. The run fails below **90% lines, 95% functions or 80% branches** overall, or below **80% lines in any source module**. Every TypeScript implementation file under `src/` must appear in the report, including newly added files.

Open `coverage/index.html` for source coverage and `playwright-report/index.html` for test results. Failed browser tests retain Playwright traces in `test-results/`.

GitHub Actions runs the same checks on Linux and Windows and uploads the test and coverage reports. The tests use a simulated host: real Power BI Desktop/Service cross-filtering, report save/reopen, export and Microsoft certification still require host-level validation. Coverage percentages do not establish that every possible input or interaction has been tested.
