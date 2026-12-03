const { test } = require('node:test');
const assert = require('node:assert/strict');
const { inspectPayload, verifyFinalPayload, dependencyNotices } = require('../scripts/package-assurance.cjs');

test('final payload validation allows only comment changes and rejects unsafe APIs', () => {
    verifyFinalPayload('const value = 1;', '/*! licence */\nconst value = 1;');
    assert.throws(() => verifyFinalPayload('const value = 1;', 'const value = 2;'));
    for (const source of ['eval("1")', 'new Function("return 1")', 'window.fetch("https://example.com")',
        'navigator["sendBeacon"]("x")', 'import("x")', 'new WebSocket("x")']) {
        assert.throws(() => inspectPayload(source));
    }
});

test('runtime notices cover Sankey and Power BI utilities as well as palettes', () => {
    const notices = dependencyNotices();
    for (const name of ['d3-sankey', 'd3-scale-chromatic', 'powerbi-visuals-utils-formattingutils', 'powerbi-visuals-utils-formattingmodel']) {
        assert.ok(notices.includes(`## ${name} `));
    }
});
