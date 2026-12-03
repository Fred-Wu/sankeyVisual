const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
    testDir: './tests/browser',
    testMatch: '**/*.spec.cjs',
    globalSetup: require.resolve('./tests/browser/setup.cjs'),
    globalTeardown: require.resolve('./tests/browser/teardown.cjs'),
    fullyParallel: true,
    forbidOnly: Boolean(process.env.CI),
    retries: 0,
    workers: 2,
    reporter: [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]],
    use: { browserName: 'chromium', viewport: { width: 1100, height: 800 }, trace: 'retain-on-failure' },
});
