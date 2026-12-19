import { createServer } from 'node:net';

// Independently delimit small client requests, even when TCP splits or combines writes.
export async function loopback(t, respond, { allowHalfOpen = false, recordRequests = true } = {}) {
  const sockets = new Set();
  const requests = [];
  let connections = 0;
  const host = '127.0.0.1';
  const server = createServer({ allowHalfOpen }, socket => {
    const connection = ++connections;
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', error => {
      if (error.code !== 'ECONNRESET' && error.code !== 'EPIPE') throw error;
    });
    let remaining = Buffer.alloc(0);
    socket.on('data', chunk => {
      remaining = Buffer.concat([remaining, chunk]);
      while (remaining.length >= 8) {
        const total = 8 + remaining.readUInt32LE(4);
        if (total < 16 || total > 128) return socket.destroy();
        if (remaining.length < total) return;
        const hex = remaining.subarray(0, total).toString('hex');
        remaining = remaining.subarray(total);
        if (recordRequests) requests.push(hex);
        respond(socket, hex, connection);
      }
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, host, resolve);
  });
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise(resolve => server.close(resolve));
  });
  return { host, port: server.address().port, requests, sockets, get connections() { return connections; } };
}
