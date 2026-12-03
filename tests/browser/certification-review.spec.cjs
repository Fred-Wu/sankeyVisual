const { test, expect } = require('./fixtures.cjs');
const { createHash } = require('node:crypto');

test('saved formatting hashes identifiers, migrates old state and restores after reopening', async ({ page }) => {
    const result = await page.evaluate(() => {
        const api = window.sankeyTest;
        const raw = api.buildNodeId('Synthetic private category', 0, 'stage0');
        const app = api.mount({ rows: [['Synthetic private category', 'Target', 1]], objects: {
            defaultNodes: { $instances: { [JSON.stringify([0, raw])]: { fill: { solid: { color: '#abcdef' } }, opacity: 50 } } },
            persistedState: { paletteState: '{"mode":"reportPalette","revision":0}',
                nodePositionMap: JSON.stringify({ [raw]: { x: 0.2, y: 0.3 } }) },
        } });
        app.flush();
        const objects = JSON.parse(JSON.stringify(app.objects));
        const rect = document.querySelector('.sankey-node');
        const before = { fill: rect.getAttribute('fill'), x: rect.getAttribute('x') };
        api.mount({ rows: [['Synthetic private category', 'Target', 1]], objects });
        return { raw, key: api.persistentNodeKey(raw), objects, before,
            after: { fill: document.querySelector('.sankey-node').getAttribute('fill'), x: document.querySelector('.sankey-node').getAttribute('x') } };
    });
    expect(result.key).toBe('sha256:' + createHash('sha256').update(result.raw).digest('hex'));
    expect(JSON.stringify(result.objects)).not.toMatch(/Synthetic private category|stage0/);
    expect(result.before.fill).toBe('#abcdef');
    expect(result.after).toEqual(result.before);
    expect(Object.keys(JSON.parse(result.objects.persistedState.nodePositionMap))).toEqual([result.key]);
});

test('escaped maximum-length categories and fields still have bounded persistent keys', async ({ page }) => {
    const result = await page.evaluate(() => {
        const api = window.sankeyTest;
        const value = '"\\'.repeat(2048);
        const raw = api.buildNodeId(value, 0, value);
        const app = api.mount({ rows: [[value, 'Target', 1]] }); app.flush();
        document.querySelector('.sankey-node').dispatchEvent(new MouseEvent('click'));
        app.editColour('#abcdef'); app.flush();
        return { rawLength: raw.length, key: api.persistentNodeKey(raw), ids: Object.keys(app.objects.defaultNodes.$instances) };
    });
    expect(result.rawLength).toBeGreaterThan(8192);
    expect(result.key).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(result.ids[0].length).toBeLessThan(100);
});

test('oversized saved colour state is cleaned, fully resettable and cannot offer new overrides at capacity', async ({ page }) => {
    const result = await page.evaluate(() => {
        const api = window.sankeyTest;
        const instances = Object.fromEntries(Array.from({ length: 2005 }, (_, index) => [
            JSON.stringify([0, api.persistentNodeKey('saved:' + index)]), { fill: { solid: { color: '#abcdef' } } },
        ]));
        instances['x'.repeat(9000)] = {};
        const app = api.mount({ objects: { defaultNodes: { $instances: instances },
            persistedState: { paletteState: '{"mode":"reportPalette","revision":0,"keyVersion":1}' } } });
        const descriptors = app.visual.getFormattingModel().cards.find(card => card.displayName === 'Node Format').revertToDefaultDescriptors;
        const resets = new Set(descriptors.map(item => item.selector?.id).filter(Boolean));
        const coversAll = Object.keys(instances).every(id => resets.has(id));
        app.flush();
        document.querySelector('.sankey-node').dispatchEvent(new MouseEvent('click'));
        const controls = app.visual.getFormattingModel().cards.find(card => card.displayName === 'Node Format')
            .groups.flatMap(group => group.slices).filter(slice => slice.control.type === 'ColorPicker').length;
        const count = Object.keys(app.objects.defaultNodes.$instances).length;
        const warning = document.querySelector('.sankey-warning').textContent;
        app.objects.defaultNodes.paletteMode = 'tableau'; app.render(); app.flush();
        return { coversAll, controls, count, warning, afterReset: Object.keys(app.objects.defaultNodes.$instances).length };
    });
    expect(result).toMatchObject({ coversAll: true, controls: 0, count: 2000, afterReset: 0 });
    expect(result.warning).toContain('override limit');
});

for (const mode of ['table', 'categorical']) {
    test(`${mode}: malformed categories and non-number measures skip only the bad rows`, async ({ page }) => {
        const result = await page.evaluate(mode => {
            const api = window.sankeyTest;
            return api.build([[new Date(NaN), 'B', 3], [{ bad: true }, 'B', 3], [Infinity, 'B', 3],
                ['A', 'B', true], ['A', 'B', '12'], ['A', 'B', { valueOf: () => 12 }], ['A', 'B', 7]], { mode });
        }, mode);
        expect(result.links).toHaveLength(1);
        expect(result.links[0].value).toBe(7);
        expect(result.warnings).toHaveLength(6);
    });
}

test('completeness warnings survive invalid-row saturation, controlled messages and interaction failures', async ({ page }) => {
    const text = await page.evaluate(async () => {
        const app = window.sankeyTest.mount({ rows: [
            ...Array.from({ length: 20 }, () => ['A', 'B', -1]),
            ...Array.from({ length: 10001 }, (_, i) => ['A' + i, 'B' + i, 1]),
        ] });
        app.host.createSelectionManager().clear = () => { throw new Error('unavailable'); };
        document.querySelector('.sankey-svg').dispatchEvent(new MouseEvent('click'));
        await new Promise(resolve => setTimeout(resolve, 0));
        return document.querySelector('.sankey-warning').textContent;
    });
    expect(text).toContain('10,000-flow processing limit');
    expect(text).toContain('top 1,000');
    expect(text).toContain('totals are incomplete');
    expect(text).toContain('could not clear');
});

test('narrow stages and excessive node density show controlled messages and recover on resizing', async ({ page }) => {
    await page.evaluate(() => window.sankeyTest.mount({ rows: [[...Array(10).fill('Stage'), 1]], viewport: { width: 180, height: 600 } }));
    await expect(page.locator('.sankey-node')).toHaveCount(0);
    await expect(page.locator('.sankey-empty')).toContainText('Resize');
    await page.evaluate(() => window.app.render({ viewport: { width: 400, height: 600 } }));
    const columns = await page.locator('.sankey-node').evaluateAll(nodes => nodes.map(node => ({ x: +node.getAttribute('x'), width: +node.getAttribute('width') })));
    expect(columns).toHaveLength(10);
    for (let i = 1; i < columns.length; i++) expect(columns[i].x).toBeGreaterThan(columns[i - 1].x + columns[i - 1].width);
    await page.evaluate(() => window.app.render({ rows: Array.from({ length: 1000 }, (_, i) => ['A' + i, 'B' + i, 1]) }));
    await expect(page.locator('.sankey-node')).toHaveCount(0);
    await expect(page.locator('.sankey-empty')).toContainText('Too many nodes');
    await page.evaluate(() => window.app.render({ rows: [['A', 'B', 1], ['C', 'D', 10000]], viewport: { width: 900, height: 600 } }));
    const geometry = await page.evaluate(() => ({
        heights: [...document.querySelectorAll('.sankey-node')].map(node => +node.getAttribute('height')),
        widths: [...document.querySelectorAll('.sankey-link')].map(node => +node.getAttribute('stroke-width')),
    }));
    expect(geometry.heights[2] / geometry.heights[0]).toBeCloseTo(10000, 3);
    expect(geometry.widths[1] / geometry.widths[0]).toBeCloseTo(10000, 3);
});

test('all high-contrast paints reject unsafe host colours, including empty-state overlays', async ({ page }) => {
    const paints = await page.evaluate(() => {
        const app = window.sankeyTest.mount({ highContrast: true });
        app.host.colorPalette.foreground.value = 'url(https://example.com/paint)';
        app.host.colorPalette.background.value = 'var(--bad)';
        app.render();
        const graph = document.querySelector('.sankey-svg').outerHTML;
        app.render({ rows: [['A', 'B', -1]] });
        return graph + document.querySelector('.sankey-svg').outerHTML;
    });
    expect(paints).not.toMatch(/url\(|var\(/);
});

test('synchronous host failures in interactions are contained and dragging still cleans up', async ({ page }) => {
    await page.evaluate(() => { window.sankeyTest.mount(); window.app.flush(); });
    const warnings = await page.evaluate(async () => {
        const app = window.app, warnings = [];
        const fail = () => { throw new Error('Host unavailable'); };
        const selection = app.host.createSelectionManager();
        selection.select = selection.clear = selection.showContextMenu = fail;
        for (const [selector, type] of [['.sankey-node', 'click'], ['.sankey-svg', 'click'], ['.sankey-svg', 'contextmenu']]) {
            document.querySelector(selector).dispatchEvent(new MouseEvent(type));
            await new Promise(resolve => setTimeout(resolve, 0));
            warnings.push(document.querySelector('.sankey-warning').textContent);
        }
        app.host.tooltipService.show = app.host.tooltipService.move = app.host.tooltipService.hide = fail;
        for (const type of ['mouseenter', 'mousemove', 'mouseleave']) {
            document.querySelector('.sankey-node').dispatchEvent(new MouseEvent(type));
            warnings.push(document.querySelector('.sankey-warning').textContent);
        }
        app.host.persistProperties = fail;
        return warnings;
    });
    expect(warnings[0]).toContain('could not apply');
    expect(warnings[1]).toContain('could not clear');
    expect(warnings[2]).toContain('context menu');
    expect(warnings.slice(3).every(text => text.includes('tooltip'))).toBe(true);
    const box = await page.locator('.sankey-node').first().boundingBox();
    await page.mouse.move(box.x + 3, box.y + 3); await page.mouse.down();
    await page.mouse.move(box.x + 35, box.y + 20); await page.mouse.up();
    await expect(page.locator('.is-dragging')).toHaveCount(0);
    await expect(page.locator('.sankey-warning')).toContainText('could not save formatting');
    await page.evaluate(() => window.app.visual.destroy());
    await expect(page.locator('.sankey-root')).toHaveCount(0);
});

test('30,000 rows render 1,000 flows and survive resizing, filtering, selection and dragging', async ({ page }) => {
    const elapsed = await page.evaluate(() => {
        const start = performance.now();
        const rows = Array.from({ length: 30000 }, (_, i) => ['A' + (i % 40), 'B' + (Math.floor(i / 40) % 25), 1]);
        const app = window.sankeyTest.mount({ rows, objects: { labels: { show: false } } }); app.flush();
        for (const width of [600, 1000, 700, 900]) app.render({ viewport: { width, height: 700 } });
        app.render({ rows: rows.slice(0, 5000) }); app.render({ rows });
        return performance.now() - start;
    });
    await expect(page.locator('.sankey-link')).toHaveCount(1000);
    await expect(page.locator('.sankey-node')).toHaveCount(65);
    await page.locator('.sankey-node').first().dispatchEvent('click');
    expect(await page.evaluate(() => window.app.records.selections.length)).toBeGreaterThan(0);
    const box = await page.locator('.sankey-node').first().boundingBox();
    await page.mouse.move(box.x + 2, box.y + 2); await page.mouse.down();
    await page.mouse.move(box.x + 25, box.y + 15); await page.mouse.up();
    expect(await page.evaluate(() => window.app.records.persisted.some(change => change.merge?.some(item => item.properties.nodePositionMap)))).toBe(true);
    expect(elapsed).toBeLessThan(15000);
    console.log(`30,000 rows / 1,000 rendered flows, repeated resize and filtering: ${Math.round(elapsed)} ms`);
});
