import test from 'node:test';
import assert from 'node:assert/strict';
import { createCdpClient } from './cdp-client.mjs';

class FakeSocket extends EventTarget {
  readyState = 1;
  sent = [];
  send(text) { this.sent.push(JSON.parse(text)); }
  reply(value) { this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(value) })); }
}

test('CDP responses may arrive out of order; events do not complete commands', async () => {
  const socket = new FakeSocket(); const client = createCdpClient(socket);
  try {
    const first = client.send('First'); const second = client.send('Second');
    socket.reply({ method: 'Page.loadEventFired' });
    socket.reply({ id: socket.sent[1].id, result: { value: 2 } });
    socket.reply({ id: socket.sent[0].id, result: { value: 1 } });
    assert.deepEqual(await Promise.all([first, second]), [{ value: 1 }, { value: 2 }]);
  } finally { client.dispose(); }
});

test('a browser protocol error rejects only its command', async () => {
  const socket = new FakeSocket(); const client = createCdpClient(socket);
  try {
    const failed = client.send('Missing'); const good = client.send('Existing');
    const rejected = assert.rejects(failed, /Unknown method/);
    socket.reply({ id: socket.sent[0].id, error: { message: 'Unknown method' } });
    socket.reply({ id: socket.sent[1].id, result: {} });
    await rejected; assert.deepEqual(await good, {});
  } finally { client.dispose(); }
});

test('connection close rejects every pending command and future commands', async () => {
  const socket = new FakeSocket(); const client = createCdpClient(socket);
  try {
    const first = assert.rejects(client.send('One'), /closed/);
    const second = assert.rejects(client.send('Two'), /closed/);
    socket.readyState = 3; socket.dispatchEvent(new Event('close'));
    await Promise.all([first, second]);
    await assert.rejects(client.send('Three'), /not open/);
  } finally { client.dispose(); }
});

test('unanswered commands time out and late responses do not revive them', async () => {
  const socket = new FakeSocket(); const client = createCdpClient(socket, { timeoutMs: 15 });
  try {
    await assert.rejects(client.send('Hung.evaluate'), /timed out: Hung.evaluate/);
    socket.reply({ id: socket.sent[0].id, result: {} });
    const next = client.send('Next'); socket.reply({ id: socket.sent[1].id, result: { ok: true } });
    assert.deepEqual(await next, { ok: true });
  } finally { client.dispose(); }
});

test('malformed messages and connection errors reject pending commands', async () => {
  for (const data of ['{', 'null', 'error']) {
    const socket = new FakeSocket(); const client = createCdpClient(socket);
    try {
      const rejected = assert.rejects(client.send('Pending'), data === 'error' ? /failed/ : /Invalid/);
      socket.dispatchEvent(data === 'error' ? new Event('error') : new MessageEvent('message', { data }));
      await rejected;
    } finally { client.dispose(); }
  }
});

test('synchronous socket send failures do not leave a pending command', async () => {
  const socket = new FakeSocket(); const client = createCdpClient(socket);
  try {
    socket.send = () => { throw new Error('Transport unavailable'); };
    await assert.rejects(client.send('CannotSend'), /Transport unavailable/);
  } finally { client.dispose(); }
});
