const { test, expect } = require('./fixtures.cjs');

const nodes = page => page.locator('.sankey-node');
async function mount(page, options = {}) {
    await page.evaluate(options => { window.sankeyTest.mount(options); window.app.flush(); }, options);
}
async function select(page, index) {
    await nodes(page).nth(index).dispatchEvent('click');
    await page.evaluate(() => window.app.flush());
}
async function edit(page, colour) {
    await page.evaluate(colour => { window.app.editColour(colour); window.app.flush(); }, colour);
}
async function colours(page) {
    await page.mouse.move(0, 0);
    await page.evaluate(() => document.activeElement.blur?.());
    return page.evaluate(() => ({
        nodes: [...document.querySelectorAll('.sankey-node')].map(el => el.getAttribute('fill')),
        links: [...document.querySelectorAll('.sankey-link')].map(el => el.getAttribute('stroke')),
    }));
}
async function palette(page, mode) {
    await page.evaluate(mode => {
        window.app.objects.defaultNodes.paletteMode = mode;
        window.app.render(); window.app.flush();
    }, mode);
}

test('report palette is the default dropdown and the old toggle is absent', async ({ page }) => {
    await mount(page);
    const model = await page.evaluate(() => window.app.visual.getFormattingModel());
    const slices = model.cards.find(c => c.displayName === 'Node Format').groups.flatMap(g => g.slices);
    expect(slices.some(s => s.control.properties.descriptor.propertyName === 'useThemePalette')).toBe(false);
    expect(slices.find(s => s.control.type === 'Dropdown').control.properties.value).toBe('reportPalette');
    expect(slices.some(s => s.control.type === 'ColorPicker')).toBe(false);
});

test('editing a node changes only that stage and outgoing links; clicks never copy its colour', async ({ page }) => {
    await mount(page, { rows: [['Same', 'Same', 'Same', 5], ['Other', 'Same', 'End', 2]] });
    await select(page, 0);
    await edit(page, '#ff8800');
    const edited = await colours(page);
    expect(edited.nodes).toEqual(['#ff8800', '#4e79a7', '#4e79a7', '#4e79a7', '#4e79a7']);
    expect(edited.links).toEqual(['#ff8800', '#4e79a7', '#4e79a7', '#4e79a7']);
    for (const index of [1, 2, 3, 4, 0, 1]) {
        await select(page, index);
        expect(await colours(page)).toEqual(edited);
    }
    for (const link of await page.locator('.sankey-link').all()) {
        await link.dispatchEvent('click');
        await page.evaluate(() => window.app.flush());
        expect(await colours(page)).toEqual(edited);
    }
    await select(page, 1);
    await edit(page, '#ff8800'); // Same custom colour as the previous node must still be a valid edit.
    const second = await colours(page);
    expect(second.nodes.slice(0, 3)).toEqual(['#ff8800', '#ff8800', '#4e79a7']);
    expect(second.links).toEqual(['#ff8800', '#ff8800', '#4e79a7', '#ff8800']);
});

test('a delayed colour edit stays bound to its original node after selection changes', async ({ page }) => {
    await mount(page);
    await select(page, 0);
    const descriptor = await page.evaluate(() => window.app.visual.getFormattingModel().cards
        .find(c => c.displayName === 'Node Format').groups.flatMap(g => g.slices)
        .find(s => s.control.type === 'ColorPicker').control.properties.descriptor);
    await select(page, 1);
    await page.evaluate(descriptor => {
        window.app.editColour('#ac1234', descriptor); window.app.flush();
    }, descriptor);
    expect((await colours(page)).nodes.slice(0, 2)).toEqual(['#ac1234', '#4e79a7']);
});

test('changing palettes discards overrides across stages and switching back cannot restore them', async ({ page }) => {
    await mount(page);
    await select(page, 0); await edit(page, '#abcdef');
    await select(page, 1); await edit(page, '#fedcba');
    await palette(page, 'tableau');
    expect((await colours(page)).nodes).toEqual(['#4e79a7', '#f28e2c', '#e15759', '#76b7b2', '#59a14f', '#edc949']);
    await select(page, 2); await edit(page, '#123abc');
    await palette(page, 'category10');
    expect((await colours(page)).nodes).toEqual(['#1f77b4', '#ff7f0e', '#2ca02c', '#d62728', '#9467bd', '#8c564b']);
    await palette(page, 'tableau');
    expect((await colours(page)).nodes[2]).toBe('#e15759');
    await palette(page, 'reportPalette');
    expect((await colours(page)).nodes).toEqual(Array(6).fill('#4e79a7'));
    expect(await page.evaluate(() => Object.keys(window.app.objects.defaultNodes.$instances))).toEqual([]);
});

test('saved overrides survive reopening and delayed edits from an old palette are ignored', async ({ page }) => {
    await mount(page); await select(page, 0); await edit(page, '#abcdef');
    const objects = await page.evaluate(() => window.app.objects);
    await mount(page, { objects });
    expect((await colours(page)).nodes[0]).toBe('#abcdef');
    await select(page, 0);
    const oldDescriptor = await page.evaluate(() => window.app.visual.getFormattingModel().cards
        .find(c => c.displayName === 'Node Format').groups.flatMap(g => g.slices)
        .find(s => s.control.type === 'ColorPicker').control.properties.descriptor);
    await palette(page, 'observable10');
    const before = await colours(page);
    await page.evaluate(descriptor => { window.app.editColour('#ff0000', descriptor); window.app.flush(); }, oldDescriptor);
    expect(await colours(page)).toEqual(before);
    await mount(page, { objects: await page.evaluate(() => window.app.objects) });
    expect(await colours(page)).toEqual(before);
});

test('legacy overrides migrate by stage without importing the shared colour control', async ({ page }) => {
    await mount(page, { objects: {
        defaultNodes: { useThemePalette: true, paletteMode: 'singleColor', fill: { solid: { color: '#ff0000' } } },
        persistedState: { nodeStyleMap: JSON.stringify({ "[0,\"stage0\",\"string\",\"East\"]": { color: '#abcdef', opacity: 35 } }) },
    } });
    expect((await colours(page)).nodes.slice(0, 2)).toEqual(['#abcdef', '#4e79a7']);
    await expect(nodes(page).first()).toHaveAttribute('fill-opacity', '0.35');
    await select(page, 1);
    expect((await colours(page)).nodes.slice(0, 2)).toEqual(['#abcdef', '#4e79a7']);
    await palette(page, 'dark2');
    expect((await colours(page)).nodes.slice(0, 2)).toEqual(['#1b9e77', '#d95f02']);
    await expect(nodes(page).first()).toHaveAttribute('fill-opacity', '0.9');
});

test('colour reset descriptors cover saved nodes, including nodes outside the current data', async ({ page }) => {
    await mount(page); await select(page, 0); await edit(page, '#abcdef');
    await page.evaluate(() => window.app.render({ rows: [['New', 'Target', 5]], objects: window.app.objects }));
    const descriptors = await page.evaluate(() => window.app.visual.getFormattingModel().cards
        .find(c => c.displayName === 'Node Format').revertToDefaultDescriptors);
    expect(descriptors).toContainEqual({ objectName: 'defaultNodes', propertyName: 'fill', selector: { id: "[0,\"sha256:35eb8a791928c7599411e61b43cdea0bdcf6b7bd53489831c136adee9cd741fc\"]" } });
});

test('damaged palette state and unrelated instances cannot colour nodes', async ({ page }) => {
    for (const paletteState of ['{bad', 'null', '{"mode":"unknown","revision":0}', '{"mode":"tableau","revision":-1}']) {
        await mount(page, { objects: { persistedState: { paletteState }, defaultNodes: {
            paletteMode: 'reportPalette', $instances: { unrelated: { fill: { solid: { color: '#ff0000' } } },
                "[0,\"sha256:35eb8a791928c7599411e61b43cdea0bdcf6b7bd53489831c136adee9cd741fc\"]": { fill: { solid: { color: ' ' } } } },
        } } });
        expect((await colours(page)).nodes).toEqual(Array(6).fill('#4e79a7'));
    }
});
