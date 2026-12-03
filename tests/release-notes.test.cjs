const assert = require('node:assert/strict');
const { test } = require('node:test');
const { extractNotes } = require('../scripts/release-notes.cjs');

const changelog = `# Changelog

## Unreleased

- Development changes.

## [0.0.1.0] - 2026-12-03

### Added

- Initial visual.

## [0.0.0.9] - 2026-12-01

- Older changes.
`;

test('development notes prefer Unreleased and omit the version heading', () => {
    assert.equal(extractNotes(changelog), '- Development changes.\n');
});

test('development notes fall back to the latest version, including with an empty Unreleased section', () => {
    const withoutNotes = changelog.replace('- Development changes.', '');
    assert.equal(extractNotes(withoutNotes), '### Added\n\n- Initial visual.\n');
    assert.equal(extractNotes(withoutNotes.replace('## Unreleased', '')), '### Added\n\n- Initial visual.\n');
    assert.equal(extractNotes('# Changelog\n\n## Unreleased\n'), 'Development build from main.\n');
});

test('numbered notes match the version, retain subsections and link to the tagged changelog', () => {
    const notes = extractNotes(changelog.replace(/\n/g, '\r\n'), '0.0.1.0', 'Fred-Wu/sankeyVisual', 'v0.0.1.0');
    assert.equal(notes, '### Added\n\n- Initial visual.\n\nFull changelog: https://github.com/Fred-Wu/sankeyVisual/blob/v0.0.1.0/CHANGELOG.md\n');
    assert.equal(extractNotes(changelog.replace('[0.0.1.0] - 2026-12-03', '0.0.1.0'), '0.0.1.0', 'Fred-Wu/sankeyVisual', 'v0.0.1.0'), notes);
});

test('numbered notes fall back to Unreleased and fail when both sections lack notes', () => {
    assert.match(extractNotes(changelog, '0.0.2.0', 'Fred-Wu/sankeyVisual', 'v0.0.2.0'), /^- Development changes\./);
    assert.throws(() => extractNotes(changelog.replace('- Development changes.', ''), '0.0.2.0'), /does not contain notes/);
});
