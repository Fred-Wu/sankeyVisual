const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const acorn = require('acorn');
const walk = require('acorn-walk');

function inspectPayload(source) {
    const tree = acorn.parse(source, { ecmaVersion: 'latest', sourceType: 'script' });
    const forbidden = new Set(['eval', 'Function', 'fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts', 'sendBeacon']);
    walk.simple(tree, {
        CallExpression: checkCall,
        NewExpression: checkCall,
        ImportExpression() { throw new Error('Dynamic imports are not allowed in the packaged visual.'); },
    });
    function checkCall(node) {
        const callee = node.callee;
        const name = callee.type === 'Identifier' ? callee.name
            : callee.type === 'MemberExpression' ? (callee.computed ? callee.property.value : callee.property.name) : undefined;
        assert.ok(!forbidden.has(name), `Disallowed compiled API: ${name}`);
    }
    return JSON.stringify(tree, (key, value) => key === 'start' || key === 'end' ? undefined : value);
}

function verifyFinalPayload(before, after) {
    assert.equal(inspectPayload(after), inspectPayload(before), 'Finalisation must not change executable JavaScript');
}

function dependencyNotices() {
    // Conservative inventory: include the entire runtime dependency closure, even
    // modules removed by tree shaking, so no bundled library loses its notice.
    const visited = new Set();
    const sections = [];
    function visit(name, parent) {
        let directory = parent;
        while (!fs.existsSync(path.join(directory, 'node_modules', name, 'package.json'))) {
            const next = path.dirname(directory);
            if (next === directory) throw new Error(`Cannot locate runtime dependency ${name}`);
            directory = next;
        }
        const root = path.join(directory, 'node_modules', name);
        if (visited.has(root)) return;
        visited.add(root);
        const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
        const licences = fs.readdirSync(root).filter(file => /^(licen[cs]e|copying|notice)(\.|$)/i.test(file));
        assert.ok(licences.length, `Missing redistribution licence for ${pkg.name}`);
        sections.push(`## ${pkg.name} ${pkg.version}\n\n${licences.sort().map(file => fs.readFileSync(path.join(root, file), 'utf8')).join('\n')}`);
        for (const dependency of Object.keys(pkg.dependencies || {}).sort()) visit(dependency, root);
    }
    const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
    for (const name of Object.keys(pkg.dependencies).filter(name => !name.startsWith('@types/')).sort()) visit(name, process.cwd());
    return sections.sort().join('\n\n');
}

module.exports = { inspectPayload, verifyFinalPayload, dependencyNotices };
