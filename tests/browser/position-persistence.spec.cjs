const { test, expect } = require('./fixtures.cjs');

test('dragging retains other saved positions, prunes absent nodes and saves only the moved node', async ({ page }) => {
    const keys = await page.evaluate(() => {
        const api = window.sankeyTest;
        const keys = Object.fromEntries(['East', 'West', 'Removed'].map(name => [name,
            api.persistentNodeKey(api.buildNodeId(name, 0, 'stage0'))]));
        const app = api.mount({ rows: [['East', 'Target', 6], ['West', 'Other', 4]], objects: { persistedState: {
            nodePositionMap: JSON.stringify({ [keys.East]: { x: 0.1, y: 0.1 },
                [keys.West]: { x: 0.5, y: 0.8 }, [keys.Removed]: { x: 0.2, y: 0.2 } }),
        } } });
        app.flush();
        return keys;
    });
    const node = page.locator('.sankey-node').first();
    const before = await node.boundingBox();
    await page.mouse.move(before.x + 3, before.y + 3); await page.mouse.down();
    await page.mouse.move(before.x + 43, before.y + 13, { steps: 3 }); await page.mouse.up();
    const after = await node.boundingBox();
    expect(after.x).toBeCloseTo(before.x + 40, 0);
    const saved = await page.evaluate(() => {
        window.app.flush();
        return JSON.parse(window.app.objects.persistedState.nodePositionMap);
    });
    expect(Object.keys(saved).sort()).toEqual([keys.East, keys.West].sort());
    expect(saved[keys.West]).toEqual({ x: 0.5, y: 0.8 });
    expect(saved[keys.East].x).toBeGreaterThan(0.1);
    const restored = await node.boundingBox();
    expect(restored.x).toBeCloseTo(after.x, 0);
    expect(restored.y).toBeCloseTo(after.y, 0);
});

test('2,000 nodes and saved positions require only linear hashing work when persisting', async ({ page }) => {
    const result = await page.evaluate(() => {
        const api = window.sankeyTest;
        const count = 2000;
        const nodes = Array.from({ length: count }, (_, index) => ({
            id: api.buildNodeId('Category ' + index + 'x'.repeat(100), 0, 'stage0'),
            x0: 80, x1: 98, y0: 20, y1: 24,
        }));
        const saved = Object.fromEntries(Array.from({ length: count }, (_, index) => [
            api.persistentNodeKey(index < count / 2 ? nodes[index].id : 'Removed ' + index), { x: 0.3, y: 0.4 },
        ]));
        const app = api.mount({ objects: { persistedState: { nodePositionMap: JSON.stringify(saved) } } });
        app.flush();
        const writesBefore = app.records.persisted.length;
        const encode = TextEncoder.prototype.encode;
        let encodings = 0;
        TextEncoder.prototype.encode = function (value) { encodings++; return encode.call(this, value); };
        try {
            // Exercise the persistence operation directly: displaying this many
            // nodes in a small viewport is intentionally blocked by the visual.
            app.visual.persistNodePositions({ nodes, links: [] }, { left: 80, right: 820, top: 20, bottom: 568 }, nodes.at(-1).id);
        } finally {
            TextEncoder.prototype.encode = encode;
        }
        const writes = app.records.persisted.slice(writesBefore);
        const positions = JSON.parse(writes[0].merge[0].properties.nodePositionMap);
        // Persisting the same state again must still be a no-op.
        app.flush();
        const beforeRepeat = app.records.persisted.length;
        app.visual.persistNodePositions({ nodes, links: [] }, { left: 80, right: 820, top: 20, bottom: 568 }, nodes.at(-1).id);
        return { count, encodings, writes: writes.length, retained: Object.keys(positions).length,
            repeats: app.records.persisted.length - beforeRepeat,
            other: positions[api.persistentNodeKey(nodes[0].id)], moved: positions[api.persistentNodeKey(nodes.at(-1).id)] };
    });
    // Count hashing inputs instead of relying on a machine-dependent timing limit.
    expect(result.encodings).toBeLessThanOrEqual(result.count * 2);
    expect(result).toMatchObject({ writes: 1, retained: 1001, repeats: 0,
        other: { x: 0.3, y: 0.4 }, moved: { x: 0, y: 0 } });
});
