const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const JSZip = require('jszip');
const buildFixture = require('./browser/build-fixture.cjs');

async function main() {
    await buildFixture();
    const config = JSON.parse(fs.readFileSync('pbiviz.json', 'utf8'));
    const packageName = `sankey-visual-${config.visual.version}.pbiviz`;
    const packages = fs.readdirSync('dist').filter(name => name.endsWith('.pbiviz'));
    assert.deepEqual(packages, [packageName], 'Packaging must leave only the consistently named current visual');
    const filename = path.resolve('dist', packageName);
    const zip = await JSZip.loadAsync(fs.readFileSync(filename));
    const resource = JSON.parse(await zip.file(`resources/${config.visual.guid}.pbiviz.json`).async('string'));
    assert.equal(resource.visual.version, config.visual.version);
    assert.equal(resource.visual.guid, config.visual.guid);
    assert.equal(resource.visual.displayName, 'Sankey Visual');
    assert.deepEqual(resource.capabilities, JSON.parse(fs.readFileSync('capabilities.json', 'utf8')));
    for (const notice of ['Copyright 2010-2026 Mike Bostock',
        'Copyright 2002 Cynthia Brewer, Mark Harrower, and The Pennsylvania State University',
        'TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION']) {
        assert.ok(resource.content.js.includes(notice), `Packaged palette licence missing: ${notice}`);
    }
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage();
        const errors = [];
        const requests = [];
        page.on('websocket', socket => requests.push(socket.url()));
        page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
        page.on('pageerror', error => errors.push(error.message));
        page.on('request', request => requests.push(request.url()));
        await page.setContent('<!doctype html><body><div id="packaged-visual"></div></body>');
        // Reuse only the simulated host/data fixtures; instantiate the packaged plugin below.
        await page.addScriptTag({ path: path.resolve('.tmp/browser-tests/host-test.js') });
        await page.evaluate(() => { window.powerbi = {}; });
        await page.addStyleTag({ content: resource.content.css });
        await page.addScriptTag({ content: resource.content.js });
        const result = await page.evaluate(guid => {
            const { host, records } = window.sankeyHost.createHost();
            const visual = window.powerbi.visuals.plugins[guid].create({ host, element: document.getElementById('packaged-visual') });
            visual.update({ type: 2, viewport: { width: 900, height: 600 }, dataViews: [
                window.sankeyHost.dataView([['Same', 'Same', 'End', 0.25]], { objects: {
                    labels: { showValue: true }, valueFormatting: { showAsPercentage: true, decimalPlaces: 1 },
                } }),
            ] });
            return {
                nodes: document.querySelectorAll('#packaged-visual .sankey-node').length,
                links: document.querySelectorAll('#packaged-visual .sankey-link').length,
                labels: Array.from(document.querySelectorAll('#packaged-visual .sankey-label'), element => element.textContent),
                events: records.events.map(event => event.name),
                cards: visual.getFormattingModel().cards.length,
            };
        }, config.visual.guid);
        assert.deepEqual(result.labels, ['Same (25.0%)', 'Same (25.0%)', 'End (25.0%)']);
        assert.equal(result.nodes, 3);
        assert.equal(result.links, 2);
        assert.deepEqual(result.events, ['renderingStarted', 'renderingFinished']);
        assert.ok(result.cards > 0);
        assert.deepEqual(errors, []);
        assert.deepEqual(requests, []);
        console.log('PASS: packaged .pbiviz plugin renders, formats values and exposes its formatting model without external requests.');
    } finally {
        await browser.close();
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
