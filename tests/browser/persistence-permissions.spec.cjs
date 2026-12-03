const { test, expect } = require('./fixtures.cjs');

const scenarios = [
    { name: 'report editing', viewMode: 1, allowInteractions: true, persist: true },
    { name: 'focus editing', viewMode: 2, allowInteractions: true, persist: true },
    { name: 'report reading', viewMode: 0, allowInteractions: true, persist: false },
    { name: 'non-interactive dashboard', viewMode: 0, allowInteractions: false, persist: false },
    { name: 'non-interactive host with an edit view', viewMode: 1, allowInteractions: false, persist: false },
    { name: 'missing view mode', viewMode: undefined, allowInteractions: true, persist: false },
    { name: 'unknown view mode', viewMode: 99, allowInteractions: true, persist: false },
    { name: 'reading with advanced edit controls requested', viewMode: 0, editMode: 1, allowInteractions: true, persist: false },
];

async function dragFirstNode(page) {
    const node = page.locator('.sankey-node').first();
    const before = await node.boundingBox();
    await page.mouse.move(before.x + 3, before.y + 3);
    await page.mouse.down();
    await page.mouse.move(before.x + 43, before.y + 13, { steps: 3 });
    await page.mouse.up();
    return { before, after: await node.boundingBox() };
}

for (const scenario of scenarios) {
    test(`${scenario.name}: interaction and persistence permissions are independent`, async ({ page }) => {
        const initial = await page.evaluate(options => {
            const api = window.sankeyTest;
            const id = api.buildNodeId('East', 0, 'stage0');
            const app = api.mount({ ...options, rows: [['East', 'Target', 6], ['West', 'Other', 4]], objects: {
                defaultNodes: { $instances: { [JSON.stringify([0, id])]: { fill: { solid: { color: '#abcdef' } } } } },
                persistedState: { paletteState: '{"mode":"reportPalette","revision":0}',
                    nodePositionMap: JSON.stringify({ [id]: { x: 0.1, y: 0.05 } }) },
            } });
            const requests = JSON.parse(JSON.stringify(app.records.persisted));
            app.flush();
            return { requests, saved: JSON.stringify(app.objects) };
        }, scenario);
        await expect(page.locator('.sankey-node').first()).toHaveAttribute('fill', '#abcdef');
        if (scenario.persist) {
            expect(initial.requests.some(change => change.merge?.some(item => item.properties.paletteState))).toBe(true);
            expect(initial.requests.some(change => change.merge?.some(item => item.properties.nodePositionMap))).toBe(true);
            expect(initial.saved).not.toContain('East');
        } else {
            expect(initial.requests).toEqual([]);
            expect(initial.saved).toContain('East'); // Rendering must not mutate report metadata either.
        }

        await page.locator('.sankey-node').first().dispatchEvent('click');
        expect(await page.evaluate(() => window.app.records.selections.length > 0)).toBe(scenario.allowInteractions);
        await page.locator('.sankey-node').first().dispatchEvent('mouseenter', { clientX: 100, clientY: 100 });
        expect(await page.evaluate(() => window.app.records.tooltips.some(item => item.type === 'show'))).toBe(true);
        await page.locator('.sankey-svg').dispatchEvent('wheel', { ctrlKey: true, deltaY: -200, clientX: 400, clientY: 300 });
        const zoomed = await page.locator('.sankey-graph-viewport').getAttribute('transform');
        expect(zoomed !== 'matrix(1 0 0 1 0 0)').toBe(scenario.allowInteractions);
        if (scenario.allowInteractions) await page.getByRole('button', { name: 'Reset zoom' }).click();

        const writesBeforeDrag = await page.evaluate(() => window.app.records.persisted.length);
        const { before, after } = await dragFirstNode(page);
        expect(after.x).toBeCloseTo(before.x + (scenario.allowInteractions ? 40 : 0), 0);
        const dragWrites = await page.evaluate(index => window.app.records.persisted.slice(index), writesBeforeDrag);
        if (scenario.persist) {
            expect(dragWrites.some(change => change.merge?.some(item => item.properties.nodePositionMap))).toBe(true);
        } else {
            expect(dragWrites).toEqual([]);
            expect(await page.evaluate(() => window.app.records.persisted)).toEqual([]);
            await page.evaluate(() => window.app.render());
            const restored = await page.locator('.sankey-node').first().boundingBox();
            expect(restored.x).toBeCloseTo(before.x, 0);
        }
    });
}

test('view-mode changes gate migrations and cancel an editing drag before reading mode', async ({ page }) => {
    await page.evaluate(() => {
        const api = window.sankeyTest;
        const id = api.buildNodeId('East', 0, 'stage0');
        api.mount({ viewMode: 0, objects: { persistedState: {
            nodeStyleMap: JSON.stringify({ [id]: { color: '#abcdef', opacity: 90 } }),
            nodePositionMap: JSON.stringify({ [id]: { x: 0.1, y: 0.1 } }),
        } } });
    });
    expect(await page.evaluate(() => window.app.records.persisted)).toEqual([]);
    await page.evaluate(() => { window.app.render({ viewMode: 1, type: 8 }); window.app.flush(); });
    expect(await page.evaluate(() => window.app.records.persisted.length)).toBeGreaterThan(0);
    const count = await page.evaluate(() => window.app.records.persisted.length);
    const box = await page.locator('.sankey-node').first().boundingBox();
    await page.mouse.move(box.x + 3, box.y + 3); await page.mouse.down();
    await page.mouse.move(box.x + 43, box.y + 13);
    await page.evaluate(() => window.app.render({ viewMode: 0, type: 8 }));
    await page.mouse.up();
    await expect(page.locator('.is-dragging')).toHaveCount(0);
    await dragFirstNode(page);
    expect(await page.evaluate(() => window.app.records.persisted.length)).toBe(count);
    await page.evaluate(() => window.app.render({ viewMode: 2, type: 8 }));
    await dragFirstNode(page);
    expect(await page.evaluate(() => window.app.records.persisted.length)).toBeGreaterThan(count);
    const afterEdit = await page.evaluate(() => { window.app.flush(); return window.app.records.persisted.length; });
    await page.evaluate(() => window.app.render({ viewMode: undefined }));
    await dragFirstNode(page);
    expect(await page.evaluate(() => window.app.records.persisted.length)).toBe(afterEdit);
});
