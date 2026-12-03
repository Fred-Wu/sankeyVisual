const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');

// Include the current reviewable changes, then clone one immutable snapshot twice.
// Neither build can reuse this checkout's node_modules or generated package files.
const root = process.cwd();
fs.mkdirSync('.tmp', { recursive: true });
const directory = fs.mkdtempSync(path.join(root, '.tmp', 'clean-repro-'));
const snapshot = path.join(directory, 'source');
fs.mkdirSync(snapshot);
const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
for (const file of new Set(files)) {
    if (!fs.existsSync(file)) continue;
    const target = path.resolve(snapshot, file);
    assert.ok(target.startsWith(snapshot + path.sep), 'Source file must remain inside the snapshot');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(file, target);
}
const git = (args, cwd = snapshot) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
git(['init', '--quiet']);
git(['config', 'core.autocrlf', 'false']);
git(['add', '.']);
git(['-c', 'user.name=Build verification', '-c', 'user.email=build@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'Independent build verification snapshot']);
const sourceCommit = git(['rev-parse', 'HEAD']);
const version = require('../package.json').version;
const hashes = [];
for (const name of ['build-a', 'build-b']) {
    const cwd = path.join(directory, name);
    // Exercise both common checkout conventions as well as separate installs.
    git(['clone', '--quiet', '--no-hardlinks', '-c', `core.autocrlf=${name === 'build-b'}`, snapshot, cwd]);
    assert.equal(git(['rev-parse', 'HEAD'], cwd), sourceCommit);
    const logPath = path.join(directory, name + '.log');
    const log = fs.openSync(logPath, 'w');
    try {
        for (const args of [['ci'], ['run', 'package']]) {
            console.log(`${name}: npm ${args.join(' ')}`);
            execFileSync(process.execPath, [process.env.npm_execpath, ...args], { cwd, stdio: ['ignore', log, log] });
        }
    } catch (error) {
        console.error(`Build failed; see ${logPath}`);
        throw error;
    } finally {
        fs.closeSync(log);
    }
    hashes.push(createHash('sha256').update(fs.readFileSync(path.join(cwd, 'dist', `sankey-visual-${version}.pbiviz`))).digest('hex'));
}
assert.equal(hashes[0], hashes[1], 'Independent clean installations must produce identical package bytes');
const result = { sourceCommit, node: process.version, platform: process.platform, packageSha256: hashes[0], builds: 2 };
fs.writeFileSync(path.join(directory, 'result.json'), JSON.stringify(result, null, 2) + '\n');
console.log(`PASS: independent clean builds SHA-256 ${hashes[0]}\nEvidence: ${directory}`);
