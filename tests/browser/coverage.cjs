module.exports = {
    name: 'Sankey functional coverage',
    outputDir: 'coverage',
    reports: ['v8', 'console-details', 'json-summary'],
    entryFilter: entry => entry.url.includes('sankey-test.js'),
    sourceFilter: sourcePath => /(?:^|\/)src\/.*\.ts$/.test(sourcePath) && !sourcePath.includes('node_modules'),
    sourcePath: sourcePath => sourcePath.replace(/^.*?\/src\//, 'src/'),
};
