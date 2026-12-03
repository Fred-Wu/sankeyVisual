const path = require('node:path');
const { test: base, expect } = require('@playwright/test');
const { CoverageReport } = require('monocart-coverage-reports');
const coverageOptions = require('./coverage.cjs');

const test = base.extend({
    page: async ({ page }, use) => {
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.coverage.startJSCoverage({ resetOnNavigation: false });
        await page.setContent('<!doctype html><html lang="en-AU"><body style="margin:0"></body></html>');
        await page.addStyleTag({ path: path.resolve(__dirname, '../../.tmp/browser-tests/sankey-test.css') });
        await page.addScriptTag({ path: path.resolve(__dirname, '../../.tmp/browser-tests/sankey-test.js') });
        await use(page);
        const coverage = await page.coverage.stopJSCoverage();
        await new CoverageReport(coverageOptions).add(coverage);
        expect(errors, 'Uncaught browser exceptions').toEqual([]);
    },
});

module.exports = { test, expect };
