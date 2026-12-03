const fs = require('node:fs/promises');
const path = require('node:path');
const JSZip = require('jszip');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { inspectCss, verifyFinalPayload, dependencyNotices } = require('./package-assurance.cjs');

async function main() {
    const config = JSON.parse(await fs.readFile('pbiviz.json', 'utf8'));
    const file = path.join('dist', `${config.visual.guid}.${config.visual.version}.pbiviz`);
    const filename = `sankey-visual-${config.visual.version}.pbiviz`;
    const resourcePath = `resources/${config.visual.guid}.pbiviz.json`;
    const zip = await JSZip.loadAsync(await fs.readFile(file));
    const resource = JSON.parse(await zip.file(resourcePath).async('string'));
    // Git may check out notices with CRLF on Windows; archive bytes must not
    // depend on core.autocrlf or the source checkout's newline convention.
    const notices = `${await fs.readFile('THIRD_PARTY_NOTICES.md', 'utf8')}\n\n${dependencyNotices()}`.replace(/\r\n?/g, '\n');
    inspectCss(resource.content.css);
    const originalJavaScript = resource.content.js;
    // The packager omits Terser's separate licence file. Keep the complete notices
    // inside the bundled JavaScript so they travel with every imported visual.
    resource.content.js = `/*!\n${notices.replaceAll('*/', '* /')}\n*/\n${resource.content.js}`;
    verifyFinalPayload(originalJavaScript, resource.content.js);
    zip.file(resourcePath, JSON.stringify(resource));
    const deterministicZip = new JSZip();
    for (const name of Object.keys(zip.files).sort()) {
        if (!zip.files[name].dir) deterministicZip.file(name, await zip.files[name].async('nodebuffer'), {
            date: new Date('2000-01-01T00:00:00Z'), createFolders: false,
        });
    }
    await fs.writeFile(path.join('dist', filename), await deterministicZip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
    const pkg = JSON.parse(await fs.readFile('package.json', 'utf8'));
    await fs.writeFile('dist/build-info.json', JSON.stringify({
        sourceCommit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
        workingTreeDirty: Boolean(execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim()),
        node: process.version,
        visualVersion: pkg.version,
        api: pkg.dependencies['powerbi-visuals-api'],
        tools: pkg.devDependencies['powerbi-visuals-tools'],
        lockfileSha256: createHash('sha256').update(await fs.readFile('package-lock.json')).digest('hex'),
        packageSha256: createHash('sha256').update(await fs.readFile(path.join('dist', filename))).digest('hex'),
    }, null, 2) + '\n');
    // Keep only the current package, including when rebuilding an existing checkout.
    // Limit cleanup to this visual's generated package names.
    for (const entry of await fs.readdir('dist', { withFileTypes: true })) {
        const prefix = [`${config.visual.guid}.`, 'sankey-visual-'].find(value => entry.name.startsWith(value));
        if (entry.isFile() && entry.name !== filename && prefix &&
            /^\d+\.\d+\.\d+\.\d+\.pbiviz$/.test(entry.name.slice(prefix.length))) {
            await fs.unlink(path.join('dist', entry.name));
        }
    }
    console.log(`Created dist/${filename} with runtime dependency notices and verified executable payload.`);
}

main().catch(error => { console.error(error); process.exitCode = 1; });
