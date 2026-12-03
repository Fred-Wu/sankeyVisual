const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const acorn = require('acorn');
const walk = require('acorn-walk');

function inspectPayload(source) {
    const tree = acorn.parse(source, { ecmaVersion: 'latest', sourceType: 'script' });
    const forbidden = new Set(['eval', 'Function', 'fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts', 'sendBeacon']);
    const constants = new Map();
    function staticString(node) {
        if (!node) return undefined;
        if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
        if (node.type === 'Identifier') return constants.get(node.name);
        if (node.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0].value.cooked;
        if (node.type === 'BinaryExpression' && node.operator === '+') {
            const left = staticString(node.left), right = staticString(node.right);
            if (left !== undefined && right !== undefined) return left + right;
        }
    }
    walk.simple(tree, { VariableDeclarator(node) {
        const value = staticString(node.init);
        if (node.id.type === 'Identifier' && value !== undefined) constants.set(node.id.name, value);
    } });
    walk.simple(tree, {
        ObjectPattern(node) {
            for (const property of node.properties) {
                if (property.type !== 'Property') continue;
                const name = property.computed ? staticString(property.key) : property.key.name ?? property.key.value;
                assert.ok(!forbidden.has(name), `Disallowed compiled API binding: ${name}`);
            }
        },
        Identifier(node) { assert.ok(!forbidden.has(node.name), `Disallowed compiled API reference: ${node.name}`); },
        MemberExpression(node) {
            const name = node.computed ? staticString(node.property) : node.property.name;
            assert.ok(!forbidden.has(name), `Disallowed compiled API reference: ${name}`);
        },
        Property(node) {
            const name = node.computed ? staticString(node.key) : node.key.name ?? node.key.value;
            assert.ok(!forbidden.has(name), `Disallowed compiled API property: ${name}`);
        },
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

function inspectCss(source) {
    // Decode CSS escapes before inspecting resource-bearing constructs. This visual
    // has no stylesheet resources, so reject local URLs as well as remote ones.
    const decoded = source.replace(/\\([a-f0-9]{1,6})\s?|\\([^\r\n])/gi,
        (_match, hex, character) => hex ? String.fromCodePoint(parseInt(hex, 16) || 0xfffd) : character)
        .replace(/\/\*[\s\S]*?\*\//g, '');
    assert.ok(!/(?:url|(?:-webkit-)?image-set)\s*\(|@import\b/i.test(decoded), 'Packaged CSS must not reference resources');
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

module.exports = { inspectCss, inspectPayload, verifyFinalPayload, dependencyNotices };
