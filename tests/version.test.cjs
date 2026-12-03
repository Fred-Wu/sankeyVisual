const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { test } = require('node:test');
const { compare } = require('../scripts/version.cjs');

function fixture(t, version = '0.0.1.0', policy = true) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sankey-version-'));
    t.after(() => {
        assert.equal(path.dirname(directory), path.resolve(os.tmpdir()));
        fs.rmSync(directory, { recursive: true, force: true });
    });
    const write = (name, data) => fs.writeFileSync(path.join(directory, name), JSON.stringify(data, null, 2) + '\n');
    const setVersion = value => {
        write('package.json', { version: value });
        write('package-lock.json', { version: value, packages: { '': { version: value } } });
        write('pbiviz.json', { version: value, visual: { version: value } });
    };
    setVersion(version);
    fs.mkdirSync(path.join(directory, 'scripts'));
    if (policy) fs.copyFileSync(path.resolve('scripts/version.cjs'), path.join(directory, 'scripts/version.cjs'));
    fs.writeFileSync(path.join(directory, 'visual.ts'), 'original');
    fs.writeFileSync(path.join(directory, 'README.md'), 'original documentation');
    const git = (...args) => execFileSync('git', args, { cwd: directory, encoding: 'utf8' }).trim();
    git('init', '--quiet');
    git('config', 'core.autocrlf', 'false');
    git('add', '.');
    git('-c', 'user.name=Version test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'baseline');
    if (version === '0.0.1.0') git('tag', 'v0.0.1.0');
    const base = git('rev-parse', 'HEAD');
    const run = (...args) => spawnSync(process.execPath, [path.resolve('scripts/version.cjs'), ...args], {
        cwd: directory, encoding: 'utf8', env: { ...process.env, VERSION_BASE: base },
    });
    return { directory, write, setVersion, run, git };
}

test('version comparison is numeric and requires four components', () => {
    assert.equal(compare('0.0.1.10', '0.0.1.9'), 1);
    assert.equal(compare('0.1.0.0', '0.0.9.9'), 1);
    assert.throws(() => compare('0.0.1', '0.0.1.0'));
    assert.throws(() => compare('0.0.1.beta', '0.0.1.0'));
});

test('code changes fail without a bump; bump synchronises all package metadata', t => {
    const f = fixture(t);
    fs.writeFileSync(path.join(f.directory, 'visual.ts'), 'changed');
    assert.equal(f.run('check').status, 1);
    assert.equal(f.run('bump').status, 0);
    assert.equal(f.run('check').status, 0);
    const pkg = JSON.parse(fs.readFileSync(path.join(f.directory, 'package.json')));
    assert.equal(pkg.version, '0.0.1.1');
    assert.equal(f.run('bump', '0.0.1.0').status, 1);
    f.write('pbiviz.json', { version: '0.0.1.0', visual: { version: '0.0.1.0' } });
    assert.equal(f.run('check').status, 1);
});

test('documentation-only changes allow the same version but reject a downgrade', t => {
    const f = fixture(t);
    f.write('README.md', 'documentation');
    assert.equal(f.run('check').status, 0);
    f.setVersion('0.0.0.9');
    assert.equal(f.run('check').status, 1);
});

test('baseline reset is allowed only when introducing the version policy', t => {
    const f = fixture(t, '1.0.0.0', false);
    f.setVersion('0.0.1.0');
    assert.equal(f.run('check').status, 0);
    f.setVersion('0.0.0.1');
    assert.equal(f.run('check').status, 1);
    const existing = fixture(t, '1.0.0.0');
    existing.setVersion('0.0.1.0');
    assert.equal(existing.run('check').status, 1);
});

test('baseline preparation keeps 0.0.1.0 until the first numbered release tag exists', t => {
    const f = fixture(t);
    f.git('tag', '--delete', 'v0.0.1.0');
    fs.writeFileSync(path.join(f.directory, 'visual.ts'), 'baseline preparation');
    assert.equal(f.run('check').status, 0);
    f.git('tag', 'v0.0.1.0');
    assert.equal(f.run('check').status, 1);
});
