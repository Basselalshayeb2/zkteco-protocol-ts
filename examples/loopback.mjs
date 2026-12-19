import { createServer } from 'node:net';
import { TcpDevice } from 'zkteco-protocol-ts';

// Script a single synthetic exchange on an ephemeral loopback port.
const script = new Map([
  ['5050827d08000000e80317fc00000000', '5050827d08000000d007fbe534120000'],
  ['5050827d08000000c90001ed34120100', '5050827d0c000000d0071e1a341201008bcb5100'],
  ['5050827d08000000e903e0e934120200', '5050827d08000000d007f9e534120200'],
]);
const host = '127.0.0.1';
const server = createServer(socket => {
  let pending = Buffer.alloc(0);
  socket.on('data', chunk => {
    pending = Buffer.concat([pending, chunk]);
    while (pending.length >= 16) {
      const response = script.get(pending.subarray(0, 16).toString('hex'));
      if (!response) return socket.destroy();
      socket.write(response, 'hex');
      pending = pending.subarray(16);
    }
  });
});
await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, host, resolve);
});
const device = new TcpDevice({ host, port: server.address().port });
try {
  console.log(await device.getTime());
} finally {
  server.close();
  await device.close();
}
