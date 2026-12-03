const path = require('node:path');
const { test: base, expect } = require('@playwright/test');
const { CoverageReport } = require('monocart-coverage-reports');
const coverageOptions = require('./coverage.cjs');

const test = base.extend({
    page: async ({ page }, use) => {
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
        const requests = [];
        page.on('websocket', socket => requests.push(socket.url()));
        page.on('request', request => { if (/^https?:/.test(request.url())) requests.push(request.url()); });
        await page.coverage.startJSCoverage({ resetOnNavigation: false });
        await page.setContent('<!doctype html><html lang="en-AU"><body style="margin:0"></body></html>');
        await page.addStyleTag({ path: path.resolve(__dirname, '../../.tmp/browser-tests/sankey-test.css') });
        await page.addScriptTag({ path: path.resolve(__dirname, '../../.tmp/browser-tests/sankey-test.js') });
        await use(page);
        const coverage = await page.coverage.stopJSCoverage();
        await new CoverageReport(coverageOptions).add(coverage);
        expect(errors, 'Browser exceptions and console errors').toEqual([]);
        expect(requests, 'No external requests during interactions').toEqual([]);
    },
});

module.exports = { test, expect };
