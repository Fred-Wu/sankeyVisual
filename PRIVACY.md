# Privacy

Sankey Visual processes the category fields and measure values supplied by Power BI in the visual's sandbox to draw flows, labels and tooltips. The visual does not include telemetry, analytics, external service calls or external JavaScript.

Selections, context menus and tooltips use Power BI host APIs. Power BI controls the report's data access, sharing, storage and row-level security; its own service terms and privacy policies apply to those services.

Node colour overrides, palette settings and manually adjusted node positions are saved as report properties through Power BI. Node identifiers include the field identity and underlying category value. These identifiers can therefore contain report data. They are not anonymised. Selection state is kept in memory rather than written into report properties. Position updates retain overrides for currently displayed nodes only, and persisted dictionaries have size limits. Colour overrides can remain when categories are filtered out so that the report retains its formatting.

Report authors should treat saved formatting metadata as part of the report when sharing it. Reset Node Format to defaults to remove stored overrides and positions. Do not assume row-level security removes values previously saved in report metadata by an author. Validate the report under its intended roles before sharing sensitive data.

For privacy questions, use the [project issue tracker](https://github.com/Fred-Wu/sankeyVisual/issues) without including confidential report data. For a suspected vulnerability, follow [SECURITY.md](SECURITY.md).
