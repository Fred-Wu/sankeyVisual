const fs = require('node:fs');

function extractNotes(changelog, version, repository, tag) {
    const sections = [];
    let current;
    for (const line of changelog.split(/\r?\n/)) {
        const heading = /^##\s+(.+?)\s*$/.exec(line);
        if (heading) {
            current = { name: heading[1].replace(/\s+-.*$/, '').replace(/^\[|\]$/g, ''), lines: [] };
            sections.push(current);
        } else if (current) {
            current.lines.push(line);
        }
    }
    const content = section => section?.lines.join('\n').trim() || '';
    const unreleased = content(sections.find(section => section.name === 'Unreleased'));
    if (!version) {
        return (unreleased || content(sections.find(section => /^\d+\./.test(section.name))) || 'Development build from main.') + '\n';
    }
    const notes = content(sections.find(section => section.name === version)) || unreleased;
    if (!notes) throw new Error(`CHANGELOG.md does not contain notes for ${version} or Unreleased.`);
    return `${notes}\n\nFull changelog: https://github.com/${repository}/blob/${tag}/CHANGELOG.md\n`;
}

if (require.main === module) {
    try {
        const tag = process.env.GITHUB_REF_TYPE === 'tag' ? process.env.GITHUB_REF_NAME : undefined;
        const notes = extractNotes(fs.readFileSync('CHANGELOG.md', 'utf8'), tag?.replace(/^v/, ''), process.env.GITHUB_REPOSITORY, tag);
        fs.writeFileSync('release-notes.md', notes);
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}

module.exports = { extractNotes };
