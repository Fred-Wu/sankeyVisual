const { test } = require('node:test');
const assert = require('node:assert/strict');
const { inspectCss, inspectPayload, verifyFinalPayload, dependencyNotices } = require('../scripts/package-assurance.cjs');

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

test('payload inspection rejects aliases, destructuring and computed API references', () => {
    for (const source of ['const send = fetch; send("x")', 'const f = window.fetch; f("x")',
        'const {fetch: f} = window; f("x")', 'const key = "Web" + "Socket"; const C = window[key]; new C("x")',
        'window["fe" + "tch"]("x")', 'const f = navigator.sendBeacon.bind(navigator); f("x")']) {
        assert.throws(() => inspectPayload(source), source);
    }
});

test('CSS resources are rejected including escaped resource constructs', () => {
    inspectCss('body { color: red; }');
    for (const css of ['a{background:url(https://example.com/a)}', '@import "https://example.com/a";',
        'a{background:image-set("https://example.com/a" 1x)}', String.raw`a{background:u\72l(x)}`,
        String.raw`@\69mport "x";`]) assert.throws(() => inspectCss(css), css);
});
