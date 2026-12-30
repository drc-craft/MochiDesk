import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Mochi } from '../scripts/sdk/mochi-sdk.mjs';

test('SDK uses loopback discovery, renews leases, releases on failure and reads split SSE', async t => {
  const calls = [];
  const server = createServer(async (req, res) => {
    assert.equal(req.headers.authorization, 'Bearer test-only');
    assert.equal(req.headers.origin, undefined);
    let data = '';
    for await (const part of req) data += part;
    calls.push([req.url, data && JSON.parse(data)]);
    if (req.url === '/v1/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(': keepalive\n\nevent: touch\ndata: {"type":"touch",');
      await delay(10);
      res.end('"actor":"pet-2","kind":"head"}\n\n');
    } else if (req.url === '/v1/state') res.end('{"actors":[{"id":"pet-2"}]}');
    else res.end('{"lease_id":"seat"}');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const dir = mkdtempSync(join(tmpdir(), 'mochi-'));
  const path = join(dir, 'bridge.json');
  t.after(() => { server.close(); unlinkSync(path); rmdirSync(dir); });
  writeFileSync(path, JSON.stringify({ version: 1, port: server.address().port, token: 'test-only',
    url: 'https://invalid.example' }));
  const client = new Mochi(path);
  const [{ id }] = await client.actors();
  await assert.rejects(client.lease([id], async key => {
    await client.move(id, -800, 20, key);
    await client.act({ actor: id, text: 'test', pose_id: 'wave' });
    await delay(350);
    throw new Error('end show');
  }, 600), /end show/);
  assert.deepEqual(calls[2], ['/v1/move', { actor: id, x: -800, y: 20, lease_id: 'seat' }]);
  assert.equal(calls[3][1].pose_id, 'wave');
  assert.equal(calls[4][1].lease_id, 'seat');
  assert.equal(calls[4][1].release, undefined);
  assert.equal(calls.at(-1)[1].release, true);
  const events = [];
  for await (const event of client.events()) events.push(event);
  assert.deepEqual(events, [{ type: 'touch', actor: id, kind: 'head' }]);
});
