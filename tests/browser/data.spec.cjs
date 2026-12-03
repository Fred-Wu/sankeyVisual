const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('./fixtures.cjs');

for (const mode of ['categorical', 'table']) {
    test(`${mode}: builds stage nodes, sums links and preserves row identities`, async ({ page }) => {
        const graph = await page.evaluate(mode => {
            const graph = window.sankeyTest.build([
                ['East', 'Online', 'A', 80], ['East', 'Online', 'B', 40], ['West', 'Retail', 'B', 20],
            ], { mode });
            return { ...graph, links: graph.links.map(link => ({ ...link, keys: link.selectionIds.map(id => id.getKey()) })) };
        }, mode);
        expect(graph.warnings).toEqual([]);
        expect(graph.nodes).toHaveLength(6);
        expect(graph.links.map(link => [link.source, link.target, link.value])).toEqual([
            ["[0,\"stage0\",\"string\",\"East\"]", "[1,\"stage1\",\"string\",\"Online\"]", 120], ["[1,\"stage1\",\"string\",\"Online\"]", "[2,\"stage2\",\"string\",\"A\"]", 80],
            ["[1,\"stage1\",\"string\",\"Online\"]", "[2,\"stage2\",\"string\",\"B\"]", 40], ["[0,\"stage0\",\"string\",\"West\"]", "[1,\"stage1\",\"string\",\"Retail\"]", 20], ["[1,\"stage1\",\"string\",\"Retail\"]", "[2,\"stage2\",\"string\",\"B\"]", 20],
        ]);
        expect(graph.links[0].keys).toHaveLength(2);
        expect(graph.nodes.find(node => node.id === "[1,\"stage1\",\"string\",\"Online\"]")).toMatchObject({ incomingValue: 120, outgoingValue: 120 });
        expect(graph.nodes.find(node => node.id === "[2,\"stage2\",\"string\",\"B\"]").incomingValue).toBe(60);
    });

    test(`${mode}: equal labels remain distinct nodes at successive stages`, async ({ page }) => {
        const graph = await page.evaluate(mode => window.sankeyTest.build([['Same', 'Same', 'Same', 5]], { mode }), mode);
        expect(graph.nodes.map(node => node.id)).toEqual(["[0,\"stage0\",\"string\",\"Same\"]", "[1,\"stage1\",\"string\",\"Same\"]", "[2,\"stage2\",\"string\",\"Same\"]"]);
        expect(graph.links.map(link => link.value)).toEqual([5, 5]);
        expect(graph.warnings).toEqual([]);
    });

    test(`${mode}: blanks omit only their adjacent edges`, async ({ page }) => {
        const graph = await page.evaluate(mode => window.sankeyTest.build([
            [null, 'B', 'C', 3], ['A', 'B', null, 7], ['A', '', 'C', 2],
        ], { mode }), mode);
        expect(graph.links.map(link => [link.source, link.target, link.value])).toEqual([
            ["[1,\"stage1\",\"string\",\"B\"]", "[2,\"stage2\",\"string\",\"C\"]", 3], ["[0,\"stage0\",\"string\",\"A\"]", "[1,\"stage1\",\"string\",\"B\"]", 7],
        ]);
        expect(graph.warnings).toHaveLength(1);
        expect(graph.warnings[0]).toContain('Row 3');
    });

    test(`${mode}: invalid weights are skipped and warning volume is bounded`, async ({ page }) => {
        const graph = await page.evaluate(mode => window.sankeyTest.build([
            ...[0, -1, NaN, Infinity, undefined, null, '', 'invalid', -Infinity, 0, 0, 0].map(value => ['A', 'B', value]),
            ['A', 'B', '12.5'], ['A', 'B', 12.5],
        ], { mode }), mode);
        expect(graph.links).toHaveLength(1);
        expect(graph.links[0].value).toBe(12.5);
        expect(graph.warnings).toHaveLength(11);
        expect(graph.warnings.at(-1)).toContain('Additional invalid rows');
    });

    test(`${mode}: parses supported pair notation and reports malformed rows`, async ({ page }) => {
        const graph = await page.evaluate(mode => window.sankeyTest.build([
            ['A -> B, C; D => E\nF \u2192 G|H', 2], ['A -> B', 3],
            ['', 1], ['not a pair', 1], ['A -> A', 1], [' -> B', 1], ['A -> ', 1],
        ], { mode }), mode);
        expect(graph.links.map(link => [link.source, link.target, link.value])).toEqual([
            ["[0,\"stage0\",\"string\",\"A\"]", "[1,\"stage0\",\"string\",\"B\"]", 5], ["[0,\"stage0\",\"string\",\"A\"]", "[1,\"stage0\",\"string\",\"C\"]", 2], ["[0,\"stage0\",\"string\",\"D\"]", "[1,\"stage0\",\"string\",\"E\"]", 2],
            ["[0,\"stage0\",\"string\",\"F\"]", "[1,\"stage0\",\"string\",\"G\"]", 2], ["[0,\"stage0\",\"string\",\"F\"]", "[1,\"stage0\",\"string\",\"H\"]", 2],
        ]);
        expect(graph.warnings).toHaveLength(5);
    });
}

test('missing data and incomplete mappings are handled without throwing', async ({ page }) => {
    const results = await page.evaluate(() => {
        const { buildSankeyData, createHost, styles } = window.sankeyTest;
        const { host } = createHost();
        return [undefined, {}, { table: { columns: [] } }, { table: { columns: [{ roles: { pairs: true } }], rows: [] } },
            { categorical: { categories: [] } }].map(view => buildSankeyData(view, host.colorPalette, styles));
    });
    for (const result of results) expect(result).toEqual({ nodes: [], links: [], warnings: [] });
});

test('legacy categorical mapping and measure fallback still work', async ({ page }) => {
    const results = await page.evaluate(() => {
        const api = window.sankeyTest;
        const { host } = api.createHost();
        const view = api.dataView([['A -> B', 4], ['B -> C', -2]]);
        delete view.categorical.categories[0].source.roles;
        const legacy = api.buildSankeyData(view, host.colorPalette, api.styles, host.createSelectionIdBuilder);
        view.categorical.categories[0].source.roles = { pairs: true };
        delete view.categorical.values[0].source.roles;
        return [legacy, api.buildSankeyData(view, host.colorPalette, api.styles)];
    });
    for (const graph of results) {
        expect(graph.links.map(link => link.value)).toEqual([4]);
        expect(graph.warnings).toHaveLength(1);
    }
});

test('table mapping uses roles even when the measure precedes categories', async ({ page }) => {
    const graph = await page.evaluate(() => {
        const api = window.sankeyTest;
        const view = api.dataView([['A', 'B', 9]], { mode: 'table' });
        view.table.columns.unshift(view.table.columns.pop());
        view.table.rows = [[9, 'A', 'B']];
        const { host } = api.createHost();
        return api.buildSankeyData(view, host.colorPalette, api.styles);
    });
    expect(graph.links[0]).toMatchObject({ source: "[0,\"stage0\",\"string\",\"A\"]", target: "[1,\"stage1\",\"string\",\"B\"]", value: 9 });
    expect(graph.links[0].selectionIds).toEqual([]);
});

test('mismatched categorical lengths do not fabricate missing stages or weights', async ({ page }) => {
    const graph = await page.evaluate(() => {
        const api = window.sankeyTest;
        const view = api.dataView([['A', 'B', 5], ['C', 'D', 6], ['E', 'F', 7]]);
        view.categorical.categories[1].values = ['B'];
        view.categorical.values[0].values = [5, 6];
        const { host } = api.createHost();
        return api.buildSankeyData(view, host.colorPalette, api.styles, host.createSelectionIdBuilder);
    });
    expect(graph.links.map(link => link.value)).toEqual([5]);
    expect(graph.warnings).toHaveLength(2);
});

test('category labels use their model format', async ({ page }) => {
    const graph = await page.evaluate(() => {
        const api = window.sankeyTest;
        const view = api.dataView([[1.25, ' B ', 2]]);
        Object.assign(view.categorical.categories[0].source, { type: { numeric: true }, format: '0.00' });
        const { host } = api.createHost();
        return api.buildSankeyData(view, host.colorPalette, api.styles);
    });
    expect(graph.nodes.map(node => node.label)).toEqual(['1.25', 'B']);
});

test('the 1,000-link limit retains largest flows and recalculates totals and identities', async ({ page }) => {
    const result = await page.evaluate(() => {
        const api = window.sankeyTest;
        const graph = api.build(Array.from({ length: 1005 }, (_, i) => ['Root', `Leaf ${i}`, i + 1]));
        return {
            count: graph.links.length, nodes: graph.nodes.length, values: graph.links.map(link => link.value),
            root: graph.nodes.find(node => node.id === "[0,\"stage0\",\"string\",\"Root\"]"), warnings: graph.warnings,
        };
    });
    expect(result.count).toBe(1000);
    expect(result.nodes).toBe(1001);
    expect(Math.min(...result.values)).toBe(6);
    expect(Math.max(...result.values)).toBe(1005);
    expect(result.root.outgoingValue).toBe(505500);
    expect(result.root.selectionIds).toHaveLength(1000);
    expect(result.warnings[0]).toContain('1,000 of 1,005');
});

test('raw and prepared CSVs agree for every group and produce the same graph', async ({ page }) => {
    const input = Object.fromEntries(['01-order-records', '02-sankey-data'].map(name =>
        [name, fs.readFileSync(path.resolve(__dirname, `../../examples/${name}.csv`), 'utf8')]));
    const result = await page.evaluate(input => {
        const api = window.sankeyTest;
        const raw = api.csvParse(input['01-order-records']);
        const prepared = api.csvParse(input['02-sankey-data']);
        const stages = ['Region', 'Channel', 'Product', 'Fulfillment'];
        const key = row => JSON.stringify(stages.map(stage => row[stage]));
        const grouped = new Map();
        for (const row of raw) grouped.set(key(row), (grouped.get(key(row)) || 0) + Number(row.Amount));
        const graph = rows => api.build(rows.map(row => [...stages.map(stage => row[stage]), Number(row.Amount)]));
        const signature = graph => ({
            nodes: graph.nodes.map(node => [node.id, node.incomingValue, node.outgoingValue]).sort(),
            links: graph.links.map(link => [link.source, link.target, link.value]).sort(),
        });
        const summary = graph(prepared);
        return {
            rawCount: raw.length, uniqueOrders: new Set(raw.map(row => row.OrderID)).size,
            groupCount: grouped.size, preparedCount: prepared.length, uniqueGroups: new Set(prepared.map(key)).size,
            mismatches: prepared.filter(row => grouped.get(key(row)) !== Number(row.Amount)),
            raw: signature(graph(raw)), prepared: signature(summary), warnings: summary.warnings,
            stageTotals: [0, 1, 2].map(stage => summary.nodes.filter(node => node.layerIndex === stage)
                .reduce((sum, node) => sum + node.outgoingValue, 0)),
        };
    }, input);
    expect(result).toMatchObject({ rawCount: 1200, uniqueOrders: 1200, groupCount: 96, preparedCount: 96, uniqueGroups: 96, mismatches: [], warnings: [] });
    expect(result.raw).toEqual(result.prepared);
    expect(result.prepared.nodes).toHaveLength(13);
    expect(result.prepared.links).toHaveLength(32);
    expect(result.stageTotals).toEqual([298893, 298893, 298893]);
});

test('style precedence, link inheritance and high contrast are applied to the graph', async ({ page }) => {
    const results = await page.evaluate(() => {
        const api = window.sankeyTest;
        const rows = [['A', 'B', 1]];
        const overrides = { nodeStyles: { "[0,\"stage0\",\"string\",\"A\"]": { color: '#ff0000', opacity: 35 } },
            linkStyles: { "[\"[0,\\\"stage0\\\",\\\"string\\\",\\\"A\\\"]\",\"[1,\\\"stage1\\\",\\\"string\\\",\\\"B\\\"]\"]": { color: '#00ff00', opacity: 25 } } };
        overrides.nodeStyles = Object.fromEntries(Object.entries(overrides.nodeStyles).map(([id, style]) => [api.persistentNodeKey(id), style]));
        return [
            api.build(rows, { styles: overrides }),
            api.build(rows, { styles: { ...overrides, inheritLinkColor: false } }),
            api.build(rows, { styles: { useThemePalette: false, nodePaletteColors: ['#111111', '#222222'] } }),
            api.build(rows, { styles: { useThemePalette: false } }),
            api.build(rows, { styles: { ...overrides, isHighContrast: true } }),
        ];
    });
    expect(results[0].nodes[0]).toMatchObject({ color: '#ff0000', opacity: 0.35 });
    expect(results[0].links[0]).toMatchObject({ color: '#00ff00', opacity: 0.25 });
    expect(results[1].links[0]).toMatchObject({ color: '#654321', opacity: 0.45 });
    expect(results[2].nodes.map(node => node.color)).toEqual(['#111111', '#222222']);
    expect(results[2].links[0].color).toBe('#111111');
    expect(results[3].nodes[0].color).toBe('#123456');
    expect(results[4].nodes[0]).toMatchObject({ color: '#000000', opacity: 1 });
    expect(results[4].links[0]).toMatchObject({ color: '#ffffff', opacity: 0.9 });
});

test('persisted style parsing rejects malformed entries and serialisation is stable', async ({ page }) => {
    const result = await page.evaluate(() => {
        const api = window.sankeyTest;
        return {
            empty: [undefined, '', '{bad', 'null'].map(api.parseStyleMap),
            parsed: api.parseStyleMap(JSON.stringify({ a: { color: ' #123456 ', opacity: 150 }, b: { color: '', opacity: 50 }, c: { color: '#fff', opacity: '50' }, d: null })),
            serialised: api.serializeStyleMap({ z: { color: '#fff', opacity: -2 }, a: { color: '#000', opacity: 45.6 } }),
            opacity: [-5, 0, 45, 100, 200, NaN, Infinity].map(api.clampOpacity),
        };
    });
    expect(result.empty).toEqual([{}, {}, {}, {}]);
    expect(result.parsed).toEqual({ a: { color: '#123456', opacity: 100 } });
    expect(result.serialised).toBe('{"a":{"color":"#000","opacity":46},"z":{"color":"#fff","opacity":0}}');
    expect(result.opacity).toEqual([0, 0, 0.45, 1, 1, 1, 1]);
});

test('palettes accept only declared names and return independent colour arrays', async ({ page }) => {
    const d3 = await import('d3');
    const result = await page.evaluate(() => {
        const api = window.sankeyTest;
        const names = Object.keys(api.nodePaletteColors);
        const original = api.getNodePaletteColors('tableau');
        original[0] = 'changed';
        return {
            valid: ['reportPalette', ...names].map(api.isNodePaletteMode),
            invalid: [undefined, '', 'unknown', 'toString', '__proto__'].map(api.isNodePaletteMode),
            palettes: names.map(name => api.getNodePaletteColors(name)),
            names,
            report: api.getNodePaletteColors('reportPalette'),
        };
    });
    expect(result.valid.every(Boolean)).toBe(true);
    expect(result.invalid.every(value => !value)).toBe(true);
    expect(result.report).toBeUndefined();
    expect(result.names).toEqual(['category10', 'observable10', 'tableau', 'dark2', 'set2', 'paired']);
    expect(result.palettes).toEqual([d3.schemeCategory10, d3.schemeObservable10, d3.schemeTableau10,
        d3.schemeDark2, d3.schemeSet2, d3.schemePaired]);
    for (const palette of result.palettes) {
        expect(palette.length).toBeGreaterThan(0);
        for (const colour of palette) expect(colour).toMatch(/^#[0-9a-f]{6}$/i);
    }
});

test('layout alignment handles omitted depth metadata and constrained columns', async ({ page }) => {
    const positions = await page.evaluate(() => {
        const align = window.sankeyTest.alignByInputOrder;
        return [align({ layerIndex: 1 }, 3), align({ layerIndex: 5 }, 3),
            align({ layerIndex: 0, depth: 1, height: 1 }, 3)];
    });
    expect(positions).toEqual([1, 2, 1]);
});
