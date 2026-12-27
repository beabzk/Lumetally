import { mkdir, access, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const directory = new URL('../data/', import.meta.url);
const file = new URL('server-country.mmdb', directory);
try {
  await access(file);
  process.exit(0);
} catch {
  /* first build */
}
await mkdir(directory, { recursive: true });
const base = 'https://github.com/sapics/ip-location-db/releases/download/';
const [data, checksum] = await Promise.all([
  fetch(`${base}latest/server-country.mmdb`),
  fetch(`${base}checksum/server-country.mmdb.sha256`),
]);
if (!data.ok || !checksum.ok) throw new Error('Country database download failed. Retry pnpm run data:prepare.');
const bytes = Buffer.from(await data.arrayBuffer());
const expected = (await checksum.text()).trim().split(/\s+/)[0];
const actual = createHash('sha256').update(bytes).digest('hex');
if (actual !== expected)
  throw new Error('Country database checksum mismatch; retry after the upstream update finishes.');
await writeFile(file, bytes);
await writeFile(
  new URL('server-country.source.json', directory),
  JSON.stringify(
    {
      source: `${base}latest/server-country.mmdb`,
      sha256: actual,
      downloadedAt: new Date().toISOString(),
      license: 'PDDL-1.0',
    },
    null,
    2,
  ),
);
console.log(`Local country database ready (${(bytes.length / 1024 / 1024).toFixed(1)} MB).`);
