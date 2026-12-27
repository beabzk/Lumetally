// Real loopback transfers for the elevated collector smoke check. Each protocol
// uses its own process so the final capture can verify attribution independently.
import net from 'node:net';
import dgram from 'node:dgram';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const mode = process.argv[2];
if (!mode) {
  const results = await Promise.all(
    ['tcp4', 'tcp6', 'udp4', 'udp6'].map(
      (mode) =>
        new Promise((resolve, reject) => {
          const child = spawn(process.execPath, [fileURLToPath(import.meta.url), mode], {
            stdio: ['ignore', 'pipe', 'pipe'],
          });
          let output = '',
            error = '';
          child.stdout.on('data', (chunk) => {
            output += chunk;
          });
          child.stderr.on('data', (chunk) => {
            error += chunk;
          });
          child.on('error', reject);
          child.on('exit', (code) =>
            code === 0 ? resolve(JSON.parse(output)) : reject(new Error(error || `Traffic probe exited ${code}`)),
          );
        }),
    ),
  );
  console.log(JSON.stringify(results));
} else {
  const host = mode.endsWith('6') ? '::1' : '127.0.0.1';
  const timeout = setTimeout(() => {
    console.error(`${mode}: transfer timed out`);
    process.exit(1);
  }, 12_000);
  let transferred = 0;
  const ports = new Set();
  if (mode.startsWith('tcp')) {
    const expected = 2 * 1024 * 1024;
    await new Promise((resolve, reject) => {
      const server = net.createServer((socket) => {
        ports.add(socket.remotePort);
        socket.pipe(socket);
      });
      server.on('error', reject);
      server.listen(0, host, () => {
        ports.add(server.address().port);
        const client = net.connect({ host, port: server.address().port }, () =>
          client.end(Buffer.alloc(expected, 0x57)),
        );
        client.on('data', (chunk) => {
          transferred += chunk.length;
        });
        client.on('error', reject);
        client.on('end', () =>
          server.close(() => (transferred === expected ? resolve() : reject(new Error('TCP payload mismatch')))),
        );
      });
    });
  } else {
    const expected = 16 * 1024;
    await new Promise((resolve, reject) => {
      const server = dgram.createSocket(mode);
      const client = dgram.createSocket(mode);
      server.on('error', reject);
      client.on('error', reject);
      server.on('message', (packet, remote) => {
        ports.add(remote.port);
        server.send(packet, remote.port, remote.address);
      });
      client.on('message', (packet) => {
        transferred += packet.length;
        if (transferred >= expected) {
          client.close();
          server.close();
          resolve();
        }
      });
      server.bind(0, host, () => {
        ports.add(server.address().port);
        for (let i = 0; i < 16; i++) client.send(Buffer.alloc(1024, 0x4c), server.address().port, host);
      });
    });
  }
  clearTimeout(timeout);
  // Keep process identity queryable through ETW's one-second buffer flush.
  await new Promise((resolve) => setTimeout(resolve, 3_000));
  console.log(JSON.stringify({ mode, pid: process.pid, transferred, host, ports: [...ports] }));
}
