# Privacy

Sankey Visual processes the category fields and measure values supplied by Power BI in the visual's sandbox to draw flows, labels and tooltips. The visual does not include telemetry, analytics, external service calls or external JavaScript.

Selections, context menus and tooltips use Power BI host APIs. Power BI controls the report's data access, sharing, storage and row-level security; its own service terms and privacy policies apply to those services.

Node colour overrides, palette settings and manually adjusted node positions are saved as report properties through Power BI. Runtime node identifiers include the field identity and underlying category value. Saved colour and position keys use deterministic SHA-256 hashes of those identifiers, so new formatting properties do not store the raw category or field text. Hashing is not encryption or anonymisation: predictable category values can still be guessed. Selection state is kept in memory rather than written into report properties. Position updates retain overrides for currently displayed nodes only, and persisted dictionaries have size limits. Colour overrides can remain when categories are filtered out so that the report retains its formatting. The visual limits stored colour overrides to 2,000 and removes excess or malformed selectors on an editable update.

Formatting writes require both an interactive host and an explicit editing view (`Edit` or `InFocusEdit`). Reading mode, non-interactive hosts and updates without a recognised editing view do not write formatting properties. Reading mode still allows selection, tooltips, zoom and temporary node dragging; dragged positions reset on the next visual update.

When an older report is opened in an editing view with interactions enabled, the visual converts supported raw formatting keys to hashes and requests removal of the old properties through Power BI. Reading views can apply the converted keys in memory without saving the migration. Save the report after migration or resetting its formatting. This cannot erase old report versions, exported copies or backups; verify those separately before sharing.

Report authors should treat saved formatting metadata as part of the report when sharing it. Reset Node Format to defaults to remove stored overrides and positions. Do not assume row-level security removes values previously saved in report metadata by an author. Validate the report under its intended roles before sharing sensitive data.

For privacy questions, use the [project issue tracker](https://github.com/Fred-Wu/sankeyVisual/issues) without including confidential report data. For a suspected vulnerability, follow [SECURITY.md](SECURITY.md).
