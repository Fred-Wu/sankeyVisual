# Sankey Visual

A custom Power BI visual for showing how values flow between categories. The width of each connection represents its value, making it easy to compare flows such as spending, customer journeys, or process stages.

## Get started

1. Import the `.pbiviz` file into your Power BI report.
2. Add **Sankey Visual** to the report canvas.
3. Add your category fields to **Source->Target Pair(s)** and a numeric measure to **Values**.

## Prepare your data

For a multi-stage Sankey, the input must describe **a path through the categories and a numeric value for that path**:

- A separate category column for each stage, with at least two stages.
- One summarised value for each distinct combination of those categories, such as an event count or total amount.

For example, a prepared summary looks like this:

| Region | Channel | Product | Fulfillment | Amount |
| --- | --- | --- | --- | ---: |
| East | Online | Product A | Delivered | 80 |
| East | Retail | Product B | Collected | 40 |
| West | Retail | Product B | Delivered | 20 |

See the example [raw records](examples/01-order-records.csv) and their [prepared summary](examples/02-sankey-data.csv).

## Use your prepared data

1. Add the category columns to **Source->Target Pair(s)** in flow order: **Region**, **Channel**, **Product**, then **Fulfillment**.
2. Add **Amount** to **Values**, using **Sum**. For event counts, use **Sum** of your prepared count column.
3. The visual converts the summary into nodes for each stage and links between adjacent stages, using the summarised values to size the flows.

Zero, negative and invalid values are skipped. Values must be numbers; numeric text and booleans are not converted. Blank stage values omit their adjacent connections.

Alternatively, use one text category column containing inline pairs. Supported arrows are `->`, `=>` and `→`. For example, `A -> B, C; D -> E` creates three connections, each with the row's full measure value. Separate pairs with semicolons or line breaks, and targets with commas or pipes. This is a two-stage format: repeated names in the source and target stages remain separate nodes. Self-pairs are ignored. Delimiters cannot be escaped, so use separate stage columns when category names contain these characters. Each cell supports at most 4,096 characters and 100 connections.

## Customise the visual

Use the Format pane to adjust node width and spacing, show or hide node and connection labels, change colours and palettes, and display values as percentages.

Choose a **Palette** under **Node Format**, or select a node and change its **Colour** to customise that node and its outgoing connections. Changing the palette resets all individual colour overrides.

Values otherwise follow the measure's Power BI format, such as currency or decimal places.

## Explore your flows

- **Select:** Click a node or connection to filter other visuals. Hold Ctrl/Cmd to select more than one; click empty space to clear.
- **Inspect:** Hover over a node or connection to see its tooltip. Right-click for the Power BI context menu.
- **Arrange:** Drag nodes to reposition them. Positions are saved when editing the report. In reading mode, dragging is temporary and resets on the next visual update.
- **Keyboard:** Use Tab to enter or leave the diagram. Within it, use arrow keys to move between nodes and connections, Home/End to reach the first/last item, Enter/Space to select, and Shift+F10 for the context menu.

For large datasets, the visual uses up to 30,000 rows and displays at most 1,000 aggregated connections. Completeness warnings remain visible when rows or connections are omitted. If the stage columns or nodes cannot fit, increase the visual size or filter the data. Up to 2,000 node colour overrides can be saved; reset Node Format to free that capacity.

## Development Note

This visual was developed with assistance from GPT models using OpenAI's Codex. The overall feature design and logic decisions are mine; GPT models were used to generate and iterate on the implementation.

## Support

Report issues or request features on [GitHub Issues](https://github.com/Fred-Wu/sankeyVisual/issues).

For development setup, testing and pull requests, see [Contributing](CONTRIBUTING.md).

## Review and privacy

See [review follow-up](docs/review-follow-up.md) for the implemented safeguards, input limits and remaining Power BI host checks. The [privacy statement](PRIVACY.md) describes report-local formatting persistence. Security reports follow [SECURITY.md](SECURITY.md).
