const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { test } = require('node:test');
const sockjs = require('sockjs');
const WebSocket = require('ws');

// These exercise the two security overrides through their real consumer,
// rather than merely checking which dependency versions were installed.
for (const framed of [false, true]) {
    test(`SockJS ${framed ? 'framed' : 'raw'} WebSocket echo remains compatible`, { timeout: 10000 }, async () => {
        const server = http.createServer();
        const service = sockjs.createServer({ log: () => {} });
        service.on('connection', connection => connection.on('data', message => connection.write(message)));
        service.installHandlers(server, { prefix: '/sankey' });
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        const route = framed ? '/sankey/000/testsession/websocket' : '/sankey/websocket';
        const client = new WebSocket(`ws://127.0.0.1:${server.address().port}${route}`);
        try {
            if (framed) {
                const [open] = await once(client, 'message');
                assert.equal(open.toString(), 'o');
            } else {
                await once(client, 'open');
            }
            const reply = once(client, 'message');
            client.send(framed ? JSON.stringify(['dependency smoke']) : 'dependency smoke');
            const [message] = await reply;
            assert.equal(message.toString(), framed ? 'a["dependency smoke"]' : 'dependency smoke');
        } finally {
            client.terminate();
            server.close();
            await once(server, 'close');
        }
    });
}
