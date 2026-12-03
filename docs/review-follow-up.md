# Certification review follow-up

This records the repository work prompted by the [initial review](https://chatgpt.com/share/6b115a2b-7d6c-83ec-bb0b-a691e91bb613) and the [follow-up review](https://chatgpt.com/share/6b116149-fd44-83ec-9071-8335ac2af333), dated 3 December 2026. It is not a certification decision.

## Implemented safeguards

- Validate colours centrally before SVG rendering, persisted overrides and tooltip use. Reject paint URLs, CSS variables, context-dependent keywords and malformed colours.
- Validate persisted JSON shape, keys, selector structure, palette revisions and size. Dictionaries are limited to 2,000 entries and 512,000 characters. Persisted node keys are fixed-length SHA-256 hashes, independent of category length and JSON escaping. Migrate supported old keys and remove old selectors on editable updates; read-only views do not write migrations.
- Limit retained colour instances to 2,000, remove excess and malformed instances, and stop offering new colour overrides at capacity. Reset descriptors include all stored instances, including entries awaiting removal and nodes outside the current filter.
- Separate category identity from formatted labels using typed raw values, stage and field identity. Link identities encode both endpoints structurally. Existing baseline reports using display-label identifiers need their node overrides and positions reapplied; ambiguous old identifiers are not automatically assigned to new fields.
- Reject overflowing contributions with a warning. Normalise layout weights while retaining original tooltip values; show a controlled message for a magnitude ratio below 1e-12.
- Warn on host segmentation, the 30,000-row boundary and rendering/pruning limits. Process at most 10 stages, 10,000 distinct flows and 300,000 contributions; reject category text over 4,096 characters and inline cells with more than 100 connections. Display at most 1,000 aggregated flows. Totals describe the displayed subset when pruning occurs.
- Prioritise all data-completeness warnings separately from bounded invalid-row details, including after interaction failures and controlled layout messages. Reject non-number measures and invalid category types/dates per row.
- Fit node width and spacing to the stage count and viewport. Show a controlled resize/filter message when columns or node density cannot fit. Preserve calculated node heights and link widths instead of enlarging small values.
- Handle render failures, synchronous interaction exceptions and rejected selection/context-menu promises. Guard tooltip and formatting-persistence calls. Initialise formatting before the first update. Cancel dragging and panning on refresh, cancellation, lost capture or destruction; ignore other pointers.
- Restore saved palette state on updates and gate all formatting persistence on both interaction permission and an explicit `Edit` or `InFocusEdit` view mode. Reading, non-interactive and unspecified/unknown view modes cannot save migrations, normalisation or dragged positions. Keep selection transient, and save only moved-node position overrides while pruning positions outside current data when editing.
- Use a background context menu for aggregates with multiple row identities rather than presenting one contributor as the aggregate.
- Add roving arrow-key navigation, visible focus, zoom buttons, touch tooltip events, high-contrast overlays and live warnings. Reset zoom when keyboard focus would be off screen.
- Declare directly imported build/test packages. Include runtime dependency licence texts, validate the final JavaScript payload and normalise ZIP timestamps and embedded licence line endings. Check repeat-package hashes and capture build provenance.

The browser suite uses a simulated host. It checks for uncaught errors, error-level console messages, external HTTP requests and WebSocket connections during tested interactions and the packaged-visual smoke test. The final-payload static check rejects known dynamic-code and network calls, including direct aliases, destructuring and statically resolved computed properties. Compiled CSS cannot reference resources. These checks guard against regressions; they are not a proof that arbitrary JavaScript cannot communicate externally.

The performance regression now mounts 30,000 rows with 1,000 rendered flows, repeatedly resizes and filters, selects a node and drags it. A separate high-cardinality case verifies a controlled message when 2,000 nodes cannot fit. These remain Chromium measurements with a simulated host.

## Local validation

- `npm run check` passed: 18 unit tests, 86 Chromium browser tests, lint, type checking, dependency audit, packaged-visual smoke test and repeated-package comparison. Coverage was 94.49% of lines, 98.80% of functions and 87.77% of branches. The audit reported zero vulnerabilities.
- `npm run test:clean-reproducibility` passed on Windows with Node.js `v24.14.0`. Two independent clones of the same temporary source snapshot each ran `npm ci` and packaging, one with LF checkout settings and one with CRLF settings. Both matched the working-checkout package.
- Package SHA-256: `85353c97e117ee51a19b856edca0970a470ec6d4e4b426cb7820270253364755`.
- The initial clean-build comparison exposed embedded licence line endings changing package bytes. Packaging now normalises them, and the independent-build test covers both checkout conventions. Logs and snapshot provenance for the final run are in `.tmp/clean-repro-CjTiYn/` locally.
- These results cover the local changes, not a newly pushed GitHub commit or a real Power BI host. Re-run the checks on the approved submission commit.

## Repository administration verified on 3 December 2026

- Corrected the existing Main ruleset to target `refs/heads/main` and require `Check (ubuntu-latest)` and `Check (windows-latest)` from GitHub Actions. Existing pull-request, linear-history, deletion and force-push rules remain in place. GitHub now reports `main` as protected.
- Added an active numbered-release ruleset for `refs/tags/v*`, preventing tag updates and deletion.
- Verified dependency vulnerability alerts, automatic security updates and private vulnerability reporting are enabled.
- The reviewed commit `01ca8afb1b754ea20056722ce4b6130ca2d98c3a` has successful CI and release workflow results. This does not establish hosted CI success for subsequent local changes.
- npm currently reports Power BI API `5.11.2` and tools `7.2.1` as latest; retained those versions. Recheck at submission time.
- Retained the GitHub contact metadata at the author's request. A monitored author email remains a publication decision.

## Still requiring Power BI or repository administration

- Validate Desktop and Service save/reopen, undo, redo, bookmarks, reset, filtering/cross-filtering, Show as a table, focus mode, drill-through, report-page/enhanced tooltips, reading mode, dashboard pinning, PDF/PowerPoint export, mobile/touch and RLS with synthetic data. Verify tooltip context for aggregates with multiple row identities. Hashes do not anonymise predictable categories; see [privacy](../PRIVACY.md).
- Test multiple visual instances and 20,000/30,000-row reports in the real host, including repeated filtering, resizing, large selections, dragging, 16-digit values and long labels. Verify Chrome, Edge, Firefox, keyboard and screen-reader behaviour. Automated Chromium tests cannot establish these host results.
- Restrict the certification branch after it exists and the submission is approved. CodeQL remains optional.
- Run independent clean-build verification from the approved source commit using `npm run test:clean-reproducibility`; see [Contributing](../CONTRIBUTING.md). Same-platform equality does not establish cross-platform reproducibility.
- Recheck API/tooling versions and Microsoft's submission requirements when preparing the submission. Provide the public privacy-policy URL in the publication metadata.
- Prepare the final submission package, example PBIX and certification branch from the approved source commit. Those deliverables remain separate from this review fix.

Version remains `0.0.1.0` under the repository's initial-baseline exception until the `v0.0.1.0` tag exists.
