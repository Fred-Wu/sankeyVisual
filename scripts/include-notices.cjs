const fs = require('node:fs/promises');
const path = require('node:path');
const JSZip = require('jszip');

async function main() {
    const config = JSON.parse(await fs.readFile('pbiviz.json', 'utf8'));
    const file = path.join('dist', `${config.visual.guid}.${config.visual.version}.pbiviz`);
    const resourcePath = `resources/${config.visual.guid}.pbiviz.json`;
    const zip = await JSZip.loadAsync(await fs.readFile(file));
    const resource = JSON.parse(await zip.file(resourcePath).async('string'));
    const notices = await fs.readFile('THIRD_PARTY_NOTICES.md', 'utf8');
    // The packager omits Terser's separate licence file. Keep the complete notices
    // inside the bundled JavaScript so they travel with every imported visual.
    resource.content.js = `/*!\n${notices.replaceAll('*/', '* /')}\n*/\n${resource.content.js}`;
    zip.file(resourcePath, JSON.stringify(resource));
    await fs.writeFile(file, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
    console.log('Included palette sources and licence notices in the .pbiviz.');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
