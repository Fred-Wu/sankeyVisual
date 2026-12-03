const { test, expect } = require('./fixtures.cjs');

async function mount(page, options = {}) {
    await page.evaluate(options => { window.sankeyTest.mount(options); }, options);
}

const node = (page, label) => page.locator(`.sankey-node[aria-label^="Node ${label},"]`);

async function geometry(page) {
    return page.locator('.sankey-node').evaluateAll(elements => elements.map(element =>
        Object.fromEntries(['x', 'y', 'width', 'height'].map(key => [key, Number(element.getAttribute(key))]))));
}

test('renders real SVG geometry and refreshes without duplicate elements', async ({ page }) => {
    await mount(page);
    await expect(page.locator('.sankey-node')).toHaveCount(6);
    await expect(page.locator('.sankey-link')).toHaveCount(5);
    await expect(page.locator('.sankey-label')).toHaveText(['East', 'Online', 'A', 'B', 'West', 'Retail']);
    for (const rect of await geometry(page)) {
        for (const value of Object.values(rect)) expect(Number.isFinite(value)).toBe(true);
        expect(rect.width).toBe(18);
        expect(rect.height).toBeGreaterThan(0);
        expect(rect.x).toBeGreaterThanOrEqual(80);
        expect(rect.x + rect.width).toBeLessThanOrEqual(820);
    }
    const links = await page.locator('.sankey-link').evaluateAll(elements => elements.map(element => ({
        path: element.getAttribute('d'), width: Number(element.getAttribute('stroke-width')),
    })));
    for (const link of links) { expect(link.path).not.toMatch(/NaN|Infinity/); expect(link.width).toBeGreaterThan(0); }
    expect(links[0].width / links[1].width).toBeCloseTo(1.5);
    await page.evaluate(() => window.app.render({ rows: [['New', 'Target', 10]], viewport: { width: 700, height: 400 } }));
    await expect(page.locator('.sankey-node')).toHaveCount(2);
    await expect(page.locator('.sankey-link')).toHaveCount(1);
    await expect(page.locator('.sankey-svg')).toHaveAttribute('viewBox', '0 0 700 400');
    expect(await page.evaluate(() => window.app.records.events.map(event => event.name))).toEqual([
        'renderingStarted', 'renderingFinished', 'renderingStarted', 'renderingFinished',
    ]);
});

test('landing, empty and small viewport states recover when valid data arrives', async ({ page }) => {
    await mount(page, { noFields: true });
    await expect(page.locator('.sankey-landing')).toBeVisible();
    await page.evaluate(() => window.app.render({ rows: [['A', 'B', 0]] }));
    await expect(page.locator('.sankey-empty')).toContainText('No valid Sankey flows');
    await expect(page.locator('.sankey-landing')).toBeHidden();
    await page.evaluate(() => window.app.render({ rows: [['A', 'B', 1]], viewport: { width: 100, height: 100 } }));
    await expect(page.locator('.sankey-empty')).toContainText('Resize');
    await page.evaluate(() => window.app.render({ viewport: { width: 900, height: 600 } }));
    await expect(page.locator('.sankey-node')).toHaveCount(2);
    await expect(page.locator('.sankey-empty')).toHaveCount(0);
});

test('invalid-row warnings are visible and cleared by the next valid update', async ({ page }) => {
    await mount(page, { rows: [['A', 'B', 1], ['A', 'B', 0], ['A', 'B', -1], ['A', 'B', null]] });
    await expect(page.locator('.sankey-warning')).toBeVisible();
    await expect(page.locator('.sankey-warning')).toContainText('(+1 more)');
    await page.evaluate(() => window.app.render({ rows: [['A', 'B', 1]] }));
    await expect(page.locator('.sankey-warning')).toBeHidden();
});

test('node and link labels follow model formats and display switches', async ({ page }) => {
    await mount(page, { format: '$#,0.00', objects: {
        labels: { showText: true, showValue: true }, linkLabels: { show: true },
    } });
    await expect(page.locator('.sankey-label').first()).toHaveText('East ($120.00)');
    await expect(page.locator('.sankey-link-label').first()).toHaveText('East -> Online ($120.00)');
    for (const [showText, showValue, expectedNode, expectedLink] of [
        [true, false, 'East', 'East -> Online'], [false, true, '$120.00', '$120.00'],
    ]) {
        await page.evaluate(({ showText, showValue }) => window.app.render({ objects: {
            labels: { show: true, showText, showValue }, linkLabels: { show: true, showText, showValue },
        } }), { showText, showValue });
        await expect(page.locator('.sankey-label').first()).toHaveText(expectedNode);
        await expect(page.locator('.sankey-link-label').first()).toHaveText(expectedLink);
    }
    for (const settings of [{ show: false }, { show: true, showText: false, showValue: false }]) {
        await page.evaluate(settings => window.app.render({ objects: { labels: settings, linkLabels: settings } }), settings);
        await expect(page.locator('.sankey-label')).toHaveCount(0);
        await expect(page.locator('.sankey-link-label')).toHaveCount(0);
    }
});

test('percentage formatting applies precision consistently to labels and tooltips', async ({ page }) => {
    await mount(page, { rows: [['A', 'B', 0.25]], objects: {
        labels: { showValue: true }, linkLabels: { show: true },
        valueFormatting: { showAsPercentage: true, decimalPlaces: 1 },
    } });
    await expect(page.locator('.sankey-label').first()).toHaveText('A (25.0%)');
    await expect(page.locator('.sankey-link-label')).toHaveText('A -> B (25.0%)');
    await node(page, 'A').hover();
    expect(await page.evaluate(() => window.app.records.tooltips.filter(item => item.type === 'show').at(-1).dataItems[0].value)).toBe('25.0%');
    const model = await page.evaluate(() => window.app.visual.getFormattingModel());
    expect(JSON.stringify(model)).toContain('Percentage decimal places');
});

test('HTML-like category text is displayed safely without creating DOM elements', async ({ page }) => {
    const label = '<img src=x onerror="window.injected=true">';
    await mount(page, { rows: [[label, 'B', 1]] });
    await expect(page.locator('.sankey-label').first()).toHaveText(label);
    await expect(page.locator('#visual img')).toHaveCount(0);
    expect(await page.evaluate(() => window.injected)).toBeUndefined();
});

test('theme, custom palette, single colour and stored overrides render correctly', async ({ page }) => {
    await mount(page);
    await expect(node(page, 'East')).toHaveAttribute('fill', '#4e79a7');
    await page.evaluate(() => window.app.render({ objects: { defaultNodes: { useThemePalette: false, paletteMode: 'okabeIto' } } }));
    await expect(node(page, 'East')).toHaveAttribute('fill', '#0072B2');
    await expect(node(page, 'Online')).toHaveAttribute('fill', '#E69F00');
    await page.evaluate(() => window.app.render({ objects: {
        defaultNodes: { useThemePalette: false, paletteMode: 'singleColor' },
        persistedState: { nodeGlobalStyle: JSON.stringify({ color: '#123456', opacity: 60 }),
            nodeStyleMap: JSON.stringify({ 'East (L1)': { color: '#abcdef', opacity: 30 } }) },
    } }));
    await expect(node(page, 'East')).toHaveAttribute('fill', '#abcdef');
    await expect(node(page, 'East')).toHaveAttribute('fill-opacity', '0.3');
    await expect(node(page, 'Online')).toHaveAttribute('fill', '#123456');
    await expect(page.locator('.sankey-link').first()).toHaveAttribute('stroke', '#abcdef');
});

test('high contrast uses host colours for nodes, links and labels', async ({ page }) => {
    await mount(page, { highContrast: true, objects: { linkLabels: { show: true } } });
    await expect(node(page, 'East')).toHaveAttribute('fill', '#000000');
    await expect(node(page, 'East')).toHaveAttribute('stroke', '#ffffff');
    await expect(page.locator('.sankey-link').first()).toHaveAttribute('stroke', '#ffffff');
    await expect(page.locator('.sankey-label').first()).toHaveAttribute('fill', '#ffffff');
    await expect(page.locator('.sankey-link-label').first()).toHaveAttribute('fill', '#ffffff');
    await page.locator('.sankey-link').first().focus();
    await expect(page.locator('.sankey-link').first()).toHaveAttribute('stroke', '#ffffff');
    await page.evaluate(() => window.app.render({ rows: [['A', 'B', 0]] }));
    await expect(page.locator('.sankey-empty rect')).toHaveAttribute('fill', '#000000');
});

test('mouse and keyboard selection send row identities, support multiselect and clear', async ({ page }) => {
    await mount(page);
    await node(page, 'East').click();
    let selections = await page.evaluate(() => window.app.records.selections);
    expect(selections.at(-1).keys).toHaveLength(2);
    expect(selections.at(-1).multi).toBe(false);
    await page.evaluate(() => window.app.flush());
    await expect(page.locator('.sankey-node-outline').first()).toHaveAttribute('stroke-width', '2');
    await node(page, 'East').click();
    expect(await page.evaluate(() => window.app.records.selections.at(-1))).toEqual({ clear: true });
    await node(page, 'West').click({ modifiers: ['Control'] });
    expect(await page.evaluate(() => window.app.records.selections.at(-1).multi)).toBe(true);
    await node(page, 'Online').focus();
    await page.keyboard.press('Enter');
    await page.locator('.sankey-link').first().focus();
    await page.keyboard.press('Control+Space');
    selections = await page.evaluate(() => window.app.records.selections);
    expect(selections.at(-1)).toMatchObject({ multi: true });
    expect(selections.at(-1).keys).toHaveLength(2);
    await page.locator('.sankey-svg').click({ position: { x: 10, y: 10 } });
    expect(await page.evaluate(() => window.app.records.selections.at(-1))).toEqual({ clear: true });
});

test('node and link tooltips use actual values and hide on blur or exit', async ({ page }) => {
    await mount(page);
    await node(page, 'Online').hover();
    let tooltip = await page.evaluate(() => window.app.records.tooltips.filter(item => item.type === 'show').at(-1));
    expect(tooltip.dataItems.map(item => [item.displayName, item.value])).toEqual([['Value', '120'], ['Incoming', '120'], ['Outgoing', '120']]);
    expect(tooltip.identities).toHaveLength(2);
    await node(page, 'Online').dispatchEvent('mousemove', { clientX: 400, clientY: 100 });
    expect(await page.evaluate(() => window.app.records.tooltips.at(-1).type)).toBe('move');
    await page.mouse.move(5, 5);
    expect(await page.evaluate(() => window.app.records.tooltips.at(-1).type)).toBe('hide');
    const link = page.locator('.sankey-link').first();
    await link.focus();
    tooltip = await page.evaluate(() => window.app.records.tooltips.filter(item => item.type === 'show').at(-1));
    expect(tooltip.dataItems[0]).toMatchObject({ header: 'East -> Online', value: '120' });
    await expect(link).not.toHaveAttribute('stroke', '#4e79a7');
    await page.evaluate(() => document.activeElement.blur());
    await expect(link).toHaveAttribute('stroke', '#4e79a7');
});

test('context menus work by mouse and keyboard for nodes, links and background', async ({ page }) => {
    await mount(page);
    await node(page, 'East').click({ button: 'right' });
    await node(page, 'West').focus();
    await page.keyboard.press('Shift+F10');
    await page.locator('.sankey-link').first().dispatchEvent('contextmenu', { clientX: 200, clientY: 200 });
    await page.locator('.sankey-link').first().focus();
    await page.keyboard.press('Shift+F10');
    await page.locator('.sankey-svg').click({ button: 'right', position: { x: 10, y: 10 } });
    const menus = await page.evaluate(() => window.app.records.menus);
    expect(menus).toHaveLength(5);
    expect(menus.slice(0, 4).every(menu => typeof menu.key === 'string')).toBe(true);
    expect(menus[4].key).toBeUndefined();
});

test('read-only host disables selection, node dragging and zoom', async ({ page }) => {
    await mount(page, { allowInteractions: false });
    const before = await geometry(page);
    await node(page, 'East').click();
    const bounds = await node(page, 'West').boundingBox();
    await page.mouse.move(bounds.x + 5, bounds.y + 5);
    await page.mouse.down();
    await page.mouse.move(bounds.x + 100, bounds.y - 40);
    await page.mouse.up();
    await node(page, 'West').focus();
    await page.keyboard.press('Enter');
    await page.locator('.sankey-link').first().dispatchEvent('click');
    await page.locator('.sankey-svg').dispatchEvent('wheel', { ctrlKey: true, deltaY: -500 });
    expect(await page.evaluate(() => window.app.records.selections)).toEqual([]);
    expect(await geometry(page)).toEqual(before);
    await expect(page.locator('.sankey-graph-viewport')).toHaveAttribute('transform', 'matrix(1 0 0 1 0 0)');
    await expect(node(page, 'East')).toHaveAttribute('role', 'img');
});

test('disabled host tooltips do not invoke tooltip services', async ({ page }) => {
    await mount(page, { tooltips: false });
    await node(page, 'East').hover();
    await page.locator('.sankey-link').first().focus();
    await page.mouse.move(5, 5);
    expect(await page.evaluate(() => window.app.records.tooltips)).toEqual([]);
});

test('dragging updates links and persists positions that survive a new visual instance', async ({ page }) => {
    await mount(page);
    await page.evaluate(() => window.app.flush());
    const target = node(page, 'West');
    const before = await target.boundingBox();
    const paths = await page.locator('.sankey-link').evaluateAll(elements => elements.map(element => element.getAttribute('d')));
    await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
    await page.mouse.down();
    await page.mouse.move(before.x + before.width / 2 + 120, before.y + before.height / 2 - 40, { steps: 5 });
    await page.mouse.up();
    expect(await page.evaluate(() => window.app.records.selections)).toEqual([]);
    const after = await target.boundingBox();
    expect(after.x).toBeCloseTo(before.x + 120, 0);
    expect(after.y).toBeCloseTo(before.y - 40, 0);
    expect(await page.locator('.sankey-link').evaluateAll(elements => elements.map(element => element.getAttribute('d')))).not.toEqual(paths);
    const objects = await page.evaluate(() => { window.app.flush(); return window.app.objects; });
    const saved = JSON.parse(objects.persistedState.nodePositionMap);
    for (const position of Object.values(saved)) {
        expect(position.x).toBeGreaterThanOrEqual(0); expect(position.x).toBeLessThanOrEqual(1);
        expect(position.y).toBeGreaterThanOrEqual(0); expect(position.y).toBeLessThanOrEqual(1);
    }
    await mount(page, { objects });
    const restored = await node(page, 'West').boundingBox();
    expect(restored.x).toBeCloseTo(after.x, 0);
    expect(restored.y).toBeCloseTo(after.y, 0);
});

test('zoom requires a modifier, supports panning and resets at the minimum scale', async ({ page }) => {
    await mount(page);
    const svg = page.locator('.sankey-svg');
    const graph = page.locator('.sankey-graph-viewport');
    await svg.dispatchEvent('wheel', { deltaY: -500, clientX: 400, clientY: 300 });
    await expect(graph).toHaveAttribute('transform', 'matrix(1 0 0 1 0 0)');
    await svg.dispatchEvent('wheel', { ctrlKey: true, deltaY: -500, clientX: 400, clientY: 300 });
    const zoomed = await graph.getAttribute('transform');
    expect(zoomed).not.toBe('matrix(1 0 0 1 0 0)');
    await expect(svg).toHaveClass(/is-pannable/);
    // Locate actual SVG background; zoomed links can cover the corners.
    const background = await page.evaluate(() => {
        const svg = document.querySelector('.sankey-svg');
        for (let y = 10; y < 550; y += 20) for (let x = 10; x < 850; x += 20) {
            if (document.elementFromPoint(x, y) === svg) return { x, y };
        }
    });
    expect(background).toBeTruthy();
    await page.mouse.move(background.x, background.y);
    await page.mouse.down();
    await page.mouse.move(background.x + 30, background.y + 25, { steps: 4 });
    await page.mouse.up();
    expect(await graph.getAttribute('transform')).not.toBe(zoomed);
    await svg.dispatchEvent('wheel', { metaKey: true, deltaY: 5000, clientX: 400, clientY: 300 });
    await expect(graph).toHaveAttribute('transform', 'matrix(1 0 0 1 0 0)');
});

test('legacy and malformed saved positions do not produce invalid geometry', async ({ page }) => {
    for (const nodePositionMap of ['{broken', JSON.stringify({ 'West (L1)': 0.2, 'East (L1)': { x: -10, y: 8 }, 'Online (L2)': { x: 'bad' }, 'A (L3)': null })]) {
        await mount(page, { objects: { persistedState: { nodePositionMap } } });
        for (const rect of await geometry(page)) {
            expect(rect.x).toBeGreaterThanOrEqual(80);
            expect(rect.y).toBeGreaterThanOrEqual(19.999);
            expect(rect.x + rect.width).toBeLessThanOrEqual(820);
            expect(rect.y + rect.height).toBeLessThanOrEqual(568.001);
        }
    }
});

test('format pane edits persist selected-node colours without changing other nodes', async ({ page }) => {
    await mount(page);
    await page.evaluate(() => window.app.flush());
    await node(page, 'East').click();
    await page.evaluate(() => window.app.flush());
    const model = await page.evaluate(() => window.app.visual.getFormattingModel());
    expect(JSON.stringify(model)).toContain('Selected node: East');
    const nodeCard = model.cards.find(card => card.displayName === 'Node Format');
    expect(nodeCard.revertToDefaultDescriptors.some(item => item.propertyName === 'nodePositionMap')).toBe(true);
    await page.evaluate(() => {
        const objects = window.app.objects;
        objects.defaultNodes = { ...objects.defaultNodes, fill: { solid: { color: '#ff8800' } } };
        window.app.render({ objects });
        window.app.flush();
    });
    await expect(node(page, 'East')).toHaveAttribute('fill', '#ff8800');
    await expect(node(page, 'West')).toHaveAttribute('fill', '#4e79a7');
    const objects = await page.evaluate(() => window.app.objects);
    expect(JSON.parse(objects.persistedState.nodeStyleMap)['East (L1)'].color).toBe('#ff8800');
});

test('global colour edits persist and obsolete link settings are cleaned up', async ({ page }) => {
    await mount(page, { objects: {
        defaultNodes: { useThemePalette: false },
        persistedState: { selectedLinkName: 'old', linkStyleMap: JSON.stringify({ old: { color: '#fff', opacity: 50 } }),
            linkFormatSyncState: JSON.stringify({ key: 'old', controlStyle: { color: '#fff', opacity: 50 }, targetStyle: { color: '#fff', opacity: 50 } }) },
    } });
    await page.evaluate(() => {
        window.app.flush();
        const objects = window.app.objects;
        objects.defaultNodes.fill = { solid: { color: '#225588' } };
        window.app.render({ objects });
        window.app.flush();
    });
    await expect(node(page, 'East')).toHaveAttribute('fill', '#225588');
    await expect(node(page, 'West')).toHaveAttribute('fill', '#225588');
    const state = await page.evaluate(() => window.app.objects.persistedState);
    expect(state.selectedLinkName).toBe('');
    expect(state.linkStyleMap).toBe('{}');
    expect(state.linkFormatSyncState).toBe('');
    expect(JSON.parse(state.nodeGlobalStyle).color).toBe('#225588');
});

test('corrupt persisted formatting and obsolete selected nodes recover safely', async ({ page }) => {
    await mount(page, { objects: { defaultNodes: { paletteMode: 'invalid', useThemePalette: false }, persistedState: {
        nodeGlobalStyle: '{bad', nodeFormatSyncState: '{bad', selectedNodeName: 'missing', nodeStyleMap: '{bad',
    } } });
    await expect(node(page, 'East')).toHaveAttribute('fill', '#4e79a7');
    await page.evaluate(() => window.app.flush());
    expect(JSON.stringify(await page.evaluate(() => window.app.visual.getFormattingModel()))).toContain('All nodes');
});

test('rendering failures are reported to the host', async ({ page }) => {
    await mount(page);
    const result = await page.evaluate(() => {
        window.app.host.colorPalette.getColor = () => { throw new Error('palette unavailable'); };
        try { window.app.render(); } catch (error) { return { message: error.message, events: window.app.records.events }; }
    });
    expect(result.message).toBe('palette unavailable');
    expect(result.events.at(-1)).toMatchObject({ name: 'renderingFailed', error: 'Error: palette unavailable' });
});

test('percentage precision is clamped to the supported range', async ({ page }) => {
    for (const [decimalPlaces, expected] of [[-1, 'A (13%)'], [0, 'A (13%)'], [8, 'A (12.500000%)']]) {
        await mount(page, { rows: [['A', 'B', 0.125]], objects: {
            labels: { showValue: true }, valueFormatting: { showAsPercentage: true, decimalPlaces },
        } });
        await expect(page.locator('.sankey-label').first()).toHaveText(expected);
    }
});

test('repeated stage labels render and unsupported palette names fall back safely', async ({ page }) => {
    for (const paletteMode of ['toString', '__proto__']) {
        await mount(page, { rows: [['Same', 'Same', 'End', 5]], objects: { defaultNodes: { useThemePalette: false, paletteMode } } });
        await expect(page.locator('.sankey-node')).toHaveCount(3);
        await expect(page.locator('.sankey-link')).toHaveCount(2);
        await expect(page.locator('.sankey-label')).toHaveText(['Same', 'Same', 'End']);
    }
});

test('dragging at a zoomed scale clamps nodes to graph bounds', async ({ page }) => {
    await mount(page);
    await page.locator('.sankey-svg').dispatchEvent('wheel', { ctrlKey: true, deltaY: -200, clientX: 80, clientY: 20 });
    const target = node(page, 'East');
    // Use the node's position after zooming, then drag well beyond the viewport.
    const bounds = await target.boundingBox();
    await page.mouse.move(bounds.x + 5, bounds.y + 5);
    await page.mouse.down();
    await page.mouse.move(bounds.x + 65, bounds.y + 25, { steps: 3 });
    await expect(target).not.toHaveAttribute('x', '80');
    await page.mouse.move(-200, -200, { steps: 3 });
    await page.mouse.up();
    await expect(target).toHaveAttribute('x', '80');
    await expect(target).toHaveAttribute('y', '20');
    await expect(target).not.toHaveClass(/is-dragging/);
});

test('hover colour handling accepts short hex, RGB and named colours', async ({ page }) => {
    for (const [colour, expected] of [['#123', 'rgb(84, 96, 108)'], ['rgb(10, 20, 30)', 'rgb(79, 86, 93)'], ['red', 'red']]) {
        await mount(page, { rows: [['A', 'B', 1]], objects: {
            defaultNodes: { useThemePalette: false }, persistedState: { nodeGlobalStyle: JSON.stringify({ color: colour, opacity: 90 }) },
        } });
        await page.locator('.sankey-link').focus();
        await expect(page.locator('.sankey-link')).toHaveAttribute('stroke', expected);
    }
});
