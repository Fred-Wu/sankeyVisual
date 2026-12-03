const { test, expect } = require('./fixtures.cjs');

const node = (page, label) => page.locator(`.sankey-node[aria-label^="Node ${label},"]`);
const link = (page, source, target) => page.locator(`.sankey-link[aria-label^="Flow ${source} to ${target},"]`);
async function mount(page, options = {}) {
    await page.evaluate(options => { window.sankeyTest.mount(options); window.app.flush(); }, options);
}
async function flush(page) {
    await page.evaluate(() => window.app.flush());
}

test('node and link keyboard focus survives selection, formatting and resize updates', async ({ page }) => {
    await mount(page);
    for (const target of [node(page, 'East'), link(page, 'East', 'Online')]) {
        await target.focus();
        await page.keyboard.press('Enter');
        await flush(page);
        await expect(target).toBeFocused();
        await page.evaluate(() => window.app.render({ viewport: { width: 800, height: 500 } }));
        await expect(target).toBeFocused();
        await page.evaluate(() => {
            window.app.objects.labels = { showValue: true };
            window.app.render();
        });
        await expect(target).toBeFocused();
    }
    await node(page, 'West').focus();
    await page.evaluate(() => window.app.render({ rows: [['East', 'Online', 'A', 5]] }));
    await expect(page.locator('.sankey-svg')).toBeFocused();
});

test('redraw does not take focus from a control outside the visual', async ({ page }) => {
    await mount(page);
    await page.evaluate(() => {
        const input = document.createElement('input');
        input.id = 'outside-control';
        document.body.appendChild(input);
        input.focus();
        window.app.render();
    });
    await expect(page.locator('#outside-control')).toBeFocused();
});

test('link selection stays visible after redraw and clears without changing its colour', async ({ page }) => {
    await mount(page);
    const selected = link(page, 'East', 'Online');
    const unrelated = link(page, 'West', 'Retail');
    const originalColour = await selected.getAttribute('stroke');
    await selected.dispatchEvent('click');
    await flush(page);
    await expect(selected).toHaveAttribute('aria-pressed', 'true');
    await expect(selected).toHaveAttribute('stroke-opacity', '1');
    await expect(unrelated).toHaveAttribute('aria-pressed', 'false');
    await expect(unrelated).toHaveAttribute('stroke-opacity', '0.2');
    await expect(selected).toHaveAttribute('stroke', originalColour);
    await page.evaluate(() => window.app.render());
    await expect(selected).toHaveAttribute('aria-pressed', 'true');
    await selected.dispatchEvent('click');
    await flush(page);
    await expect(selected).toHaveAttribute('aria-pressed', 'false');
    await expect(selected).toHaveAttribute('stroke-opacity', '0.45');
});

test('Ctrl selection retains multiple nodes and removes only the toggled rows', async ({ page }) => {
    await mount(page);
    await node(page, 'East').dispatchEvent('click');
    await flush(page);
    await node(page, 'West').dispatchEvent('click', { ctrlKey: true });
    await flush(page);
    await expect(node(page, 'East')).toHaveAttribute('aria-pressed', 'true');
    await expect(node(page, 'West')).toHaveAttribute('aria-pressed', 'true');
    const outlines = await page.locator('.sankey-node-outline').evaluateAll(elements => [elements[0], elements[4]]
        .map(element => element.getAttribute('stroke-width')));
    expect(outlines).toEqual(['2', '2']);
    await node(page, 'East').dispatchEvent('click', { ctrlKey: true });
    await flush(page);
    await expect(node(page, 'East')).toHaveAttribute('aria-pressed', 'false');
    await expect(node(page, 'West')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('.sankey-svg').dispatchEvent('click');
    await flush(page);
    await expect(page.locator('[aria-pressed="true"]')).toHaveCount(0);
});

test('host-restored selection and clear update the current graph in high contrast', async ({ page }) => {
    await mount(page, { highContrast: true });
    await page.evaluate(() => {
        const ids = window.sankeyTest.build([['West', 'Retail', 'B', 20]]).nodes[0].selectionIds;
        window.app.restoreSelection(ids);
    });
    await expect(node(page, 'West')).toHaveAttribute('aria-pressed', 'true');
    await expect(node(page, 'East')).toHaveAttribute('aria-pressed', 'false');
    await expect(link(page, 'West', 'Retail')).toHaveAttribute('stroke-opacity', '1');
    await expect(link(page, 'East', 'Online')).toHaveAttribute('stroke-opacity', '0.2');
    await page.evaluate(() => window.app.restoreSelection([]));
    await expect(page.locator('[aria-pressed="true"]')).toHaveCount(0);
    await expect(link(page, 'East', 'Online')).toHaveAttribute('stroke-opacity', '1');
});

for (const scale of [0.5, 1.5]) {
    test(`drag follows the pointer at ${scale * 100}% report scale, including zoom`, async ({ page }) => {
        await mount(page);
        await page.evaluate(scale => {
            const visual = document.getElementById('visual');
            visual.style.transform = `scale(${scale})`;
            visual.style.transformOrigin = '0 0';
        }, scale);
        const target = node(page, 'West');
        for (const zoom of [false, true]) {
            if (zoom) await page.locator('.sankey-svg').dispatchEvent('wheel', {
                ctrlKey: true, deltaY: -150, clientX: 80 * scale, clientY: 500 * scale,
            });
            const before = await target.boundingBox();
            const x = before.x + before.width / 2;
            const y = before.y + before.height / 2;
            await page.mouse.move(x, y);
            await page.mouse.down();
            await page.mouse.move(x + 40, y - 20, { steps: 5 });
            await page.mouse.up();
            const after = await target.boundingBox();
            expect(after.x - before.x).toBeCloseTo(40, 0);
            expect(after.y - before.y).toBeCloseTo(-20, 0);
            await flush(page);
            const persisted = await target.boundingBox();
            expect(persisted.x).toBeCloseTo(after.x, 0);
            expect(persisted.y).toBeCloseTo(after.y, 0);
        }
    });
}

test('wheel zoom stays under the pointer and panning follows report scaling', async ({ page }) => {
    await mount(page);
    await page.evaluate(() => {
        document.getElementById('visual').style.transform = 'scale(0.5)';
        document.getElementById('visual').style.transformOrigin = '0 0';
    });
    const result = await page.evaluate(() => {
        const graph = document.querySelector('.sankey-graph-viewport');
        const svg = document.querySelector('.sankey-svg');
        const pointer = new DOMPoint(200, 150);
        const anchor = pointer.matrixTransform(graph.getScreenCTM().inverse());
        svg.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: -500, clientX: pointer.x, clientY: pointer.y }));
        const after = anchor.matrixTransform(graph.getScreenCTM());
        return { x: after.x, y: after.y };
    });
    expect(result.x).toBeCloseTo(200, 0);
    expect(result.y).toBeCloseTo(150, 0);
    const background = await page.evaluate(() => {
        const svg = document.querySelector('.sankey-svg');
        for (let y = 10; y < 290; y += 10) for (let x = 10; x < 440; x += 10) {
            if (document.elementFromPoint(x, y) === svg) return { x, y };
        }
    });
    expect(background).toBeTruthy();
    const before = await node(page, 'East').boundingBox();
    await page.mouse.move(background.x, background.y);
    await page.mouse.down();
    await page.mouse.move(background.x + 20, background.y + 15, { steps: 4 });
    await page.mouse.up();
    const after = await node(page, 'East').boundingBox();
    expect(after.x - before.x).toBeCloseTo(20, 0);
    expect(after.y - before.y).toBeCloseTo(15, 0);
});
