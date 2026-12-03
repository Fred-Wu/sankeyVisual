const assert = require('node:assert/strict');
const fs = require('node:fs');
const { CoverageReport } = require('monocart-coverage-reports');
const options = require('./coverage.cjs');

module.exports = async () => {
    const result = await new CoverageReport(options).generate();
    assert.ok(result, 'Browser coverage must be collected');
    const paths = result.files.map(file => file.sourcePath);
    for (const name of fs.readdirSync('src', { recursive: true }).filter(name => name.endsWith('.ts') && !name.endsWith('.d.ts'))) {
        const sourcePath = `src/${name.replaceAll('\\', '/')}`;
        assert.ok(paths.includes(sourcePath), `${sourcePath} must be included in coverage`);
    }
    for (const [metric, minimum] of Object.entries({ lines: 90, functions: 95, branches: 80 })) {
        assert.ok(result.summary[metric].pct >= minimum,
            `${metric} coverage ${result.summary[metric].pct}% is below ${minimum}%`);
    }
    for (const file of result.files) {
        assert.ok(file.summary.lines.pct >= 80, `${file.sourcePath} line coverage is below 80%`);
    }
};
