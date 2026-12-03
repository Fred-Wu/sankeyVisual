const { test, expect } = require('./fixtures.cjs');

test('all colour sources reject paint URLs, CSS variables and invalid values', async ({ page }) => {
    const result = await page.evaluate(() => {
        const api = window.sankeyTest;
        const bad = ['url(https://example.com/paint)', 'url(#paint)', 'var(--paint)', 'currentColor', 'inherit', 'none', 'rgb(1,2)', 'x'.repeat(129), null];
        const valid = ['#abc', '#abcd', '#12345678', 'rgba(1, 2, 3, 0.5)', 'rgb(10%, 20%, 30%)', 'red', 'transparent', 'hsl(20, 30%, 40%)'];
        const app = api.mount({ objects: { labels: { fill: { solid: { color: bad[0] } } },
            linkLabels: { show: true, fill: { solid: { color: bad[1] } } } } });
        app.host.colorPalette.getColor = () => ({ value: bad[0] });
        app.render();
        return {
            invalid: bad.map(value => api.safeColour(value)), valid: valid.map(value => api.safeColour(value)),
            paint: [...document.querySelectorAll('[fill], [stroke]')].flatMap(el => [el.getAttribute('fill'), el.getAttribute('stroke')]).filter(Boolean),
            styles: api.parseStyleMap(JSON.stringify({ bad: { color: bad[0], opacity: 20 } })),
        };
    });
    expect(new Set(result.invalid)).toEqual(new Set(['#4e79a7']));
    expect(result.valid).toEqual(['#abc', '#abcd', '#12345678', 'rgba(1, 2, 3, 0.5)', 'rgb(10%, 20%, 30%)', 'red', 'transparent', 'hsl(20, 30%, 40%)']);
    expect(result.paint.some(value => /url|var\(/.test(value))).toBe(false);
    expect(result.styles).toEqual({});
});

test('persisted dictionaries reject hostile shapes and keys and bound output size', async ({ page }) => {
    const result = await page.evaluate(() => {
        const api = window.sankeyTest;
        const bad = [undefined, 'null', '[]', '42', '"text"', '{bad', ' '.repeat(api.maxStateLength + 1)];
        const object = JSON.parse('{"__proto__":{"polluted":true},"constructor":{},"prototype":{},"safe":{"color":"red","opacity":20}}');
        const large = Object.fromEntries(Array.from({ length: 2100 }, (_, i) => ['key' + i, 'a'.repeat(1000)]));
        return { empty: bad.map(api.readDictionary), parsed: api.parseStyleMap(JSON.stringify(object)),
            limited: Object.keys(api.readDictionary(JSON.stringify(Object.fromEntries(Array.from({ length: 2100 }, (_, i) => [i, 1]))))).length,
            size: api.writeDictionary(large).length, polluted: {}.polluted,
            longKey: api.readDictionary(JSON.stringify({ ['x'.repeat(api.maxKeyLength + 1)]: 1 })),
        };
    });
    expect(result.empty.every(value => Object.keys(value).length === 0)).toBe(true);
    expect(result.parsed).toEqual({ safe: { color: 'red', opacity: 20 } });
    expect(result.polluted).toBeUndefined();
    expect(result.limited).toBe(2000);
    expect(result.size).toBeLessThanOrEqual(512000);
    expect(result.longKey).toEqual({});
});

for (const mode of ['table', 'categorical']) {
    test(`${mode}: identities preserve raw types, whitespace and field names across display formats`, async ({ page }) => {
        const result = await page.evaluate(mode => {
            const api = window.sankeyTest;
            const { host } = api.createHost();
            const view = api.dataView([[1.21, 'B', 2], [1.24, 'B', 3], ['1.21', 'B', 4], [' B ', 'B', 5], ['B', 'B', 6]], { mode });
            const column = view.metadata.columns[0];
            column.type = { numeric: true }; column.format = '0.0';
            const build = () => api.buildSankeyData(view, host.colorPalette, api.styles);
            const first = build(); column.format = '0.000'; const reformatted = build();
            column.queryName = 'replacement.field'; const replaced = build();
            return { first, reformatted, replaced, dates: [api.buildNodeId(new Date('2020-01-01'), 0, 'date'), api.buildNodeId('2020-01-01T00:00:00.000Z', 0, 'date')] };
        }, mode);
        expect(result.first.nodes.filter(node => node.layerIndex === 0)).toHaveLength(5);
        expect(result.first.nodes[0].label).toBe(result.first.nodes[2].label);
        expect(result.first.nodes.map(node => node.id)).toEqual(result.reformatted.nodes.map(node => node.id));
        expect(result.first.nodes[0].id).not.toBe(result.replaced.nodes[0].id);
        expect(result.dates[0]).not.toBe(result.dates[1]);
    });

    test(`${mode}: ambiguous delimiters cannot merge unrelated flows`, async ({ page }) => {
        const graph = await page.evaluate(mode => window.sankeyTest.build([
            ['A', 'B (L1)|||C', 7], ['A (L1)|||B', 'C', 11], ['__proto__', 'constructor', 1], ['日本語😀', 'prototype', 2],
        ], { mode }), mode);
        expect(graph.links.map(link => link.value)).toEqual([7, 11, 1, 2]);
        expect(new Set(graph.links.map(link => link.key)).size).toBe(4);
    });

    test(`${mode}: limits disclose incomplete data and reject oversized input`, async ({ page }) => {
        const result = await page.evaluate(mode => {
            const api = window.sankeyTest;
            const { host } = api.createHost();
            const view = api.dataView([['A', 'B', 1]], { mode }); view.metadata.segment = {};
            return {
                partial: api.buildSankeyData(view, host.colorPalette, api.styles).warnings,
                rows: api.build(Array.from({ length: 30001 }, () => ['A', 'B', 1]), { mode }),
                stages: api.build([[...Array(11).fill('A'), 1]], { mode }).warnings,
                text: api.build([['a'.repeat(4097), 'B', 1]], { mode }).warnings,
                inline: api.build([['A -> ' + Array.from({ length: 101 }, (_, i) => 'B' + i).join(','), 1]], { mode }).warnings,
                longInline: api.build([['a'.repeat(4097) + ' -> B', 1]], { mode }).warnings,
            };
        }, mode);
        expect(result.partial.join(' ')).toContain('partial data');
        expect(result.rows.links[0].value).toBe(30000);
        expect(result.rows.warnings.join(' ')).toContain('30,000-row');
        expect(result.stages.join(' ')).toContain('10 category');
        expect(result.text.join(' ')).toContain('text limit');
        expect(result.inline.join(' ')).toContain('connection limit');
        expect(result.longInline.join(' ')).toContain('text limit');
    });
}

test('overflow and extreme magnitudes produce finite geometry or a controlled message', async ({ page }) => {
    const result = await page.evaluate(() => {
        const api = window.sankeyTest;
        const graph = api.build([['A', 'B', 1e308], ['A', 'B', 1e308]]);
        const snapshots = [];
        for (const rows of [[['A', 'B', 1e308]], [['A', 'B', 5e-324]], [['A', 'B', 1e16]], [['A', 'B', 1e308], ['A', 'C', 1e-308]]]) {
            api.mount({ rows });
            snapshots.push({ html: document.querySelector('.sankey-svg').outerHTML, message: document.querySelector('.sankey-empty')?.textContent });
        }
        return { graph, snapshots };
    });
    expect(result.graph.links[0].value).toBe(1e308);
    expect(result.graph.warnings.join(' ')).toContain('numeric range');
    expect(result.snapshots.every(snapshot => !/NaN|Infinity/.test(snapshot.html))).toBe(true);
    expect(result.snapshots.at(-1).message).toContain('differ too greatly');
});

test('malformed settings, early formatting and host rejections recover without uncaught errors', async ({ page }) => {
    const result = await page.evaluate(async () => {
        const api = window.sankeyTest;
        const { host } = api.createHost();
        const early = new api.Visual({ host, element: document.body });
        const cards = early.getFormattingModel().cards.length; early.destroy(); early.update({});
        const app = api.mount({ objects: { layout: { nodeWidth: Infinity, nodePadding: -100 }, labels: { fontSize: NaN },
            valueFormatting: { decimalPlaces: NaN } } });
        const selection = app.host.createSelectionManager();
        for (const method of ['select', 'clear', 'showContextMenu']) selection[method] = () => Promise.reject(new Error('Host unavailable'));
        document.querySelector('.sankey-node').dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await new Promise(resolve => setTimeout(resolve, 0));
        const selectionWarning = document.querySelector('.sankey-warning').textContent;
        document.querySelector('.sankey-svg').dispatchEvent(new MouseEvent('click'));
        await new Promise(resolve => setTimeout(resolve, 0));
        const clearWarning = document.querySelector('.sankey-warning').textContent;
        document.querySelector('.sankey-svg').dispatchEvent(new MouseEvent('contextmenu'));
        await new Promise(resolve => setTimeout(resolve, 0));
        return { cards, selectionWarning, clearWarning, menuWarning: document.querySelector('.sankey-warning').textContent,
            html: document.querySelector('.sankey-svg').outerHTML };
    });
    expect(result.cards).toBeGreaterThan(0);
    expect(result.selectionWarning).toContain('could not apply');
    expect(result.clearWarning).toContain('could not clear');
    expect(result.menuWarning).toContain('context menu is unavailable');
    expect(result.html).not.toMatch(/NaN|Infinity/);
});

test('saved palette state restores on bookmarks and non-interactive updates never persist migration', async ({ page }) => {
    const result = await page.evaluate(() => {
        const api = window.sankeyTest;
        const app = api.mount(); app.flush();
        document.querySelector('.sankey-node').dispatchEvent(new MouseEvent('click'));
        app.editColour('#abcdef'); app.flush();
        const saved = JSON.parse(JSON.stringify(app.objects));
        app.objects.defaultNodes.paletteMode = 'tableau'; app.render(); app.flush();
        app.render({ objects: saved });
        const restored = document.querySelector('.sankey-node').getAttribute('fill');
        app.render({ objects: {} }); app.flush();
        const reset = document.querySelector('.sankey-node').getAttribute('fill');
        const readonly = api.mount({ allowInteractions: false });
        return { restored, reset, persisted: readonly.records.persisted };
    });
    expect(result.restored).toBe('#abcdef');
    expect(result.reset).toBe('#4e79a7');
    expect(result.persisted).toEqual([]);
});

test('roving keyboard focus, zoom buttons and high-contrast live warnings are accessible', async ({ page }) => {
    await page.evaluate(() => window.sankeyTest.mount({ highContrast: true, rows: [['A', 'B', 1], ['C', 'D', -1]] }));
    await expect(page.locator('.sankey-svg')).toHaveAttribute('role', 'group');
    await expect(page.locator('[data-focus-key][tabindex="0"]')).toHaveCount(1);
    await page.locator('[data-focus-key][tabindex="0"]').focus();
    for (const key of ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'End', 'Home']) await page.keyboard.press(key);
    await expect(page.locator('[data-focus-key][tabindex="0"]')).toHaveCount(1);
    await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
    await expect(page.locator('.sankey-graph-viewport')).not.toHaveAttribute('transform', 'matrix(1 0 0 1 0 0)');
    await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
    await page.getByRole('button', { name: 'Reset zoom' }).click();
    await expect(page.locator('.sankey-warning')).toHaveAttribute('aria-live', 'polite');
    await expect(page.locator('.sankey-warning')).toHaveCSS('color', 'rgb(255, 255, 255)');
    await expect(page.locator('.sankey-warning')).toHaveCSS('background-color', 'rgb(0, 0, 0)');
});

test('pointer cancellation, refresh and destruction clean up active gestures', async ({ page }) => {
    await page.evaluate(() => window.sankeyTest.mount());
    const node = page.locator('.sankey-node').first();
    let box = await node.boundingBox();
    await page.mouse.move(box.x + 3, box.y + 3); await page.mouse.down();
    await node.dispatchEvent('pointermove', { pointerId: 99, clientX: 500, clientY: 500 });
    await expect(node).toHaveAttribute('x', '80');
    await page.mouse.move(box.x + 30, box.y + 20);
    await node.dispatchEvent('lostpointercapture', { pointerId: 1 });
    await page.mouse.up();
    expect(await page.evaluate(() => window.app.records.persisted.some(item => item.merge?.some(entry => entry.properties.nodePositionMap)))).toBe(false);
    box = await node.boundingBox();
    await page.mouse.move(box.x + 3, box.y + 3); await page.mouse.down();
    await page.mouse.move(box.x + 40, box.y + 10);
    await page.evaluate(() => window.app.render()); await page.mouse.up();
    await expect(page.locator('.is-dragging')).toHaveCount(0);
    box = await page.locator('.sankey-node').first().boundingBox();
    await page.mouse.move(box.x + 3, box.y + 3); await page.mouse.down();
    await page.mouse.move(box.x + 30, box.y + 10);
    await page.evaluate(() => window.app.visual.destroy()); await page.mouse.up();
    await expect(page.locator('.sankey-root')).toHaveCount(0);
});

test('30,000 high-cardinality rows stay bounded before rendering', async ({ page }) => {
    const result = await page.evaluate(() => {
        const start = performance.now();
        const graph = window.sankeyTest.build(Array.from({ length: 30000 }, (_, i) => Array.from({ length: 10 }, (_, stage) => `${stage}:${i}`).concat(1)));
        return { elapsed: performance.now() - start, links: graph.links.length, warnings: graph.warnings };
    });
    expect(result.links).toBe(1000);
    expect(result.warnings.join(' ')).toContain('processing limit');
    expect(result.elapsed).toBeLessThan(15000);
    console.log(`30,000 rows / 10 stages preprocessing: ${Math.round(result.elapsed)} ms`);
});

test('touch tooltips, independent instances and mapping guards use the host contract', async ({ page }) => {
    const result = await page.evaluate(() => {
        const api = window.sankeyTest;
        const app = api.mount();
        const element = document.createElement('div'); document.body.appendChild(element);
        const secondHost = api.createHost();
        const second = new api.Visual({ host: secondHost.host, element });
        second.update({ type: 2, viewport: { width: 400, height: 300 }, dataViews: [api.dataView([['X', 'Y', 1]])] });
        for (const selector of ['.sankey-node', '.sankey-link']) {
            element.querySelector(selector).dispatchEvent(new PointerEvent('pointerup', { pointerType: 'touch', clientX: 100, clientY: 100 }));
        }
        const countBefore = document.querySelectorAll('.sankey-root').length;
        second.destroy();
        const view = api.dataView([['A', 'B', 1]]);
        view.metadata.columns.push({ roles: { values: true } });
        const measures = api.buildSankeyData(view, app.host.colorPalette, api.styles).warnings;
        view.metadata.columns.pop(); view.metadata.columns[0].queryName = 'x'.repeat(4097);
        return { countBefore, countAfter: document.querySelectorAll('.sankey-root').length,
            touches: secondHost.records.tooltips.filter(item => item.type === 'show').map(item => item.isTouchEvent),
            measures, fields: api.buildSankeyData(view, app.host.colorPalette, api.styles).warnings };
    });
    expect(result.countBefore).toBe(2);
    expect(result.countAfter).toBe(1);
    expect(result.touches).toEqual([true, true]);
    expect(result.measures.join(' ')).toContain('single Values');
    expect(result.fields.join(' ')).toContain('identifier');
});
