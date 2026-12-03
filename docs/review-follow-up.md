# Certification review follow-up

This records the repository work prompted by the [3 December 2026 review](https://chatgpt.com/share/6b115a2b-7d6c-83ec-bb0b-a691e91bb613). It is not a certification decision.

## Implemented safeguards

- Validate colours centrally before SVG rendering, persisted overrides and tooltip use. Reject paint URLs, CSS variables, context-dependent keywords and malformed colours.
- Validate persisted JSON shape, keys, selector structure, palette revisions and size. Dictionaries are limited to 2,000 entries and 512,000 characters; identifiers are limited to 8,192 characters.
- Separate category identity from formatted labels using typed raw values, stage and field identity. Link identities encode both endpoints structurally. Existing baseline reports using display-label identifiers need their node overrides and positions reapplied; ambiguous old identifiers are not automatically assigned to new fields.
- Reject overflowing contributions with a warning. Normalise layout weights while retaining original tooltip values; show a controlled message for a magnitude ratio below 1e-12.
- Warn on host segmentation, the 30,000-row boundary and rendering/pruning limits. Process at most 10 stages, 10,000 distinct flows and 300,000 contributions; reject category text over 4,096 characters and inline cells with more than 100 connections. Display at most 1,000 aggregated flows. Totals describe the displayed subset when pruning occurs.
- Handle render failures and rejected selection/context-menu promises. Initialise formatting before the first update. Cancel dragging and panning on refresh, cancellation, lost capture or destruction; ignore other pointers.
- Restore saved palette state on updates, avoid migration writes when interactions are disabled, keep selection transient, and save only moved-node position overrides while pruning positions outside current data.
- Use a background context menu for aggregates with multiple row identities rather than presenting one contributor as the aggregate.
- Add roving arrow-key navigation, visible focus, zoom buttons, touch tooltip events, high-contrast overlays and live warnings. Reset zoom when keyboard focus would be off screen.
- Declare directly imported build/test packages. Include runtime dependency licence texts, validate the final JavaScript payload and normalise ZIP timestamps. Check repeat-package hashes and capture build provenance.

The browser suite uses a simulated host. It checks for uncaught errors, error-level console messages and external HTTP requests during tested interactions. The final-payload static check rejects known dynamic-code and network calls; it is a guard against regressions, not a proof that arbitrary JavaScript cannot communicate externally.

## Still requiring Power BI or repository administration

- Validate Desktop and Service save/reopen, undo, bookmarks, reset, filters, drill-through, report-page tooltips, reading mode, dashboard pinning, PDF/PowerPoint export, mobile/touch and RLS with synthetic data. Saved formatting identifiers contain category data; see [privacy](../PRIVACY.md).
- Test multiple visual instances and 20,000/30,000-row reports in the real host, including repeated filtering, resizing, large selections and dragging. The automated high-cardinality benchmark measures preprocessing in Chromium only.
- Review main-branch and numbered-tag protections, dependency security alerts, private vulnerability reporting and optional CodeQL configuration in GitHub. Local changes do not establish that these account settings are enabled.
- Verify byte reproducibility in independent clean checkouts and across build hosts. The automated check compares repeat builds in one checkout; it does not establish cross-platform reproducibility.
- Recheck API/tooling versions and Microsoft's submission requirements when preparing the submission. Provide the public privacy-policy URL in the publication metadata.
- Prepare the final submission package, example PBIX and certification branch from the approved source commit. Those deliverables remain separate from this review fix.

Version remains `0.0.1.0` under the repository's initial-baseline exception until the `v0.0.1.0` tag exists.
