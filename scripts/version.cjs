const fs = require('node:fs');
const { execFileSync } = require('node:child_process');

function parts(version) {
    if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
        throw new Error(`Expected a four-part numeric version, received ${version}`);
    }
    const numbers = version.split('.').map(Number);
    if (!numbers.every(Number.isSafeInteger)) throw new Error('Version components must be safe integers.');
    return numbers;
}

function compare(left, right) {
    const a = parts(left);
    const b = parts(right);
    for (let index = 0; index < a.length; index++) {
        if (a[index] !== b[index]) return Math.sign(a[index] - b[index]);
    }
    return 0;
}

function main() {
    const files = ['package.json', 'package-lock.json', 'pbiviz.json'];
    const texts = files.map(file => fs.readFileSync(file, 'utf8'));
    const [pkg, lock, visual] = texts.map(text => JSON.parse(text));
    const version = pkg.version;
    parts(version);
    if ([lock.version, lock.packages[''].version, visual.visual.version, visual.version].some(value => value !== version)) {
        throw new Error('Version fields in package.json, package-lock.json and pbiviz.json must match.');
    }

    if (process.argv[2] === 'bump') {
        const next = parts(version);
        next[3]++;
        const target = process.argv[3] || next.join('.');
        if (compare(target, version) <= 0) throw new Error('The new version must be higher than the current version.');
        pkg.version = lock.version = lock.packages[''].version = visual.visual.version = visual.version = target;
        [pkg, lock, visual].forEach((data, index) => {
            const newline = texts[index].includes('\r\n') ? '\r\n' : '\n';
            const indent = texts[index].match(/\n( +)"/)[1].length;
            fs.writeFileSync(files[index], (JSON.stringify(data, null, indent) + '\n').replace(/\n/g, newline));
        });
        console.log(`Version updated to ${target}`);
        return;
    }
    if (process.argv[2] !== 'check') throw new Error('Usage: node scripts/version.cjs check | bump [version]');

    const base = process.env.VERSION_BASE;
    if (base && !/^0+$/.test(base)) {
        if (!/^[a-f0-9]{40}$/i.test(base)) throw new Error('VERSION_BASE must be a full commit SHA.');
        const git = args => execFileSync('git', args, { encoding: 'utf8' }).trim();
        const previous = JSON.parse(git(['show', `${base}:package.json`])).version;
        const changed = git(['diff', '--name-only', '--no-renames', base, '--']).split('\n');
        const codeChanged = changed.some(file => file && !file.endsWith('.md') && !file.startsWith('docs/'));
        // Establish the requested development baseline once, when this policy is introduced.
        const introducingPolicy = !git(['ls-tree', '--name-only', base, '--', 'scripts/version.cjs']);
        const initialReset = introducingPolicy && previous === '1.0.0.0' && version === '0.0.1.0';
        const preparingBaseline = previous === '0.0.1.0' && version === '0.0.1.0'
            && !git(['tag', '--list', 'v0.0.1.0']);
        if (!initialReset && !preparingBaseline && (compare(version, previous) < 0 || (codeChanged && compare(version, previous) === 0))) {
            throw new Error(`Code changes require a version newer than ${previous}. Run npm run version:bump.`);
        }
    }
    console.log(`Version ${version} is valid and synchronised.`);
}

if (require.main === module) {
    try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}

module.exports = { compare };
