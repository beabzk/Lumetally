import { spawnSync } from 'node:child_process';
import { mkdirSync, copyFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const debug = process.argv.includes('--debug');
const result = spawnSync('cargo', ['build', '-p', 'lumetally-collector', ...(debug ? [] : ['--release'])], {
  cwd: root,
  stdio: 'inherit',
  shell: false,
});
if (result.status !== 0) process.exit(result.status ?? 1);
const version = spawnSync('rustc', ['-vV'], { encoding: 'utf8', shell: false });
const target = version.stdout.match(/^host: (.+)$/m)?.[1];
if (!target || !target.includes('windows')) throw new Error('Lumetally desktop builds require Windows.');
const destination = path.join(root, 'src-tauri', 'binaries');
mkdirSync(destination, { recursive: true });
copyFileSync(
  path.join(root, 'target', debug ? 'debug' : 'release', 'lumetally-collector.exe'),
  path.join(destination, `lumetally-collector-${target}.exe`),
);
