const { CoverageReport } = require('monocart-coverage-reports');
const options = require('./coverage.cjs');
const buildFixture = require('./build-fixture.cjs');

module.exports = async () => {
    await new CoverageReport(options).cleanCache();
    await buildFixture();
};
