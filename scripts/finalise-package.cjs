const fs = require('node:fs/promises');
const path = require('node:path');
const JSZip = require('jszip');

async function main() {
    const config = JSON.parse(await fs.readFile('pbiviz.json', 'utf8'));
    const file = path.join('dist', `${config.visual.guid}.${config.visual.version}.pbiviz`);
    const filename = `sankey-visual-${config.visual.version}.pbiviz`;
    const resourcePath = `resources/${config.visual.guid}.pbiviz.json`;
    const zip = await JSZip.loadAsync(await fs.readFile(file));
    const resource = JSON.parse(await zip.file(resourcePath).async('string'));
    const notices = await fs.readFile('THIRD_PARTY_NOTICES.md', 'utf8');
    // The packager omits Terser's separate licence file. Keep the complete notices
    // inside the bundled JavaScript so they travel with every imported visual.
    resource.content.js = `/*!\n${notices.replaceAll('*/', '* /')}\n*/\n${resource.content.js}`;
    zip.file(resourcePath, JSON.stringify(resource));
    await fs.writeFile(path.join('dist', filename), await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
    // Keep only the current package, including when rebuilding an existing checkout.
    // Limit cleanup to this visual's generated package names.
    for (const entry of await fs.readdir('dist', { withFileTypes: true })) {
        const prefix = [`${config.visual.guid}.`, 'sankey-visual-'].find(value => entry.name.startsWith(value));
        if (entry.isFile() && entry.name !== filename && prefix &&
            /^\d+\.\d+\.\d+\.\d+\.pbiviz$/.test(entry.name.slice(prefix.length))) {
            await fs.unlink(path.join('dist', entry.name));
        }
    }
    console.log(`Created dist/${filename} with palette sources and licence notices.`);
}

main().catch(error => { console.error(error); process.exitCode = 1; });
