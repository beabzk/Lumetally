// Single central version command for every manifest in the repository.
//
//   pnpm version:set 0.1.0-beta.1
//   pnpm version:bump patch|minor|major|prerelease [preid]
//   pnpm version:tag [--push]
//   pnpm version:notes [version]
//   pnpm version:check [--tag v0.1.0-beta.1]
//
// `set` and `bump` validate SemVer 2.0, update every manifest, rename the
// CHANGELOG.md [Unreleased] section to the new version and update its git tag
// links. `tag` creates the annotated git tag v<version> for the current commit.
// `notes` prints the CHANGELOG.md section for a version as release notes.
// `check` verifies package.json, Cargo.toml, Cargo.lock, src-tauri/tauri.conf.json
// and CHANGELOG.md all agree (and optionally that a release tag matches).
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const file = (...parts) => path.join(root, ...parts);
const REPO = 'https://github.com/beabzk/Lumetally';

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
function localDate(now = new Date()) {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function updateChangelog(version, date = localDate()) {
  const changelog = file('CHANGELOG.md');
  let text = readFileSync(changelog, 'utf8');
  const unreleased = /^## \[Unreleased\][ \t]*$/m;
  const heading = new RegExp(`^## \\[${escapeRegExp(version)}\\]`, 'm');
  if (unreleased.test(text) && !heading.test(text)) {
    // Rename [Unreleased] to the release heading and open a fresh section.
    text = text.replace(unreleased, `## [Unreleased]\n\n## [${version}] - ${date}`);
  } else if (!unreleased.test(text) && !heading.test(text)) {
    const firstEntry = /^## \[/m.exec(text);
    const entry = `## [${version}] - ${date}\n\n`;
    text = firstEntry
      ? text.slice(0, firstEntry.index) + entry + text.slice(firstEntry.index)
      : `${text.trimEnd()}\n\n${entry}`;
  }
  const lines = text.split(/\r?\n/);
  const linkPattern = /^\[([^\]]+)\]:\s*(\S+)\s*$/;
  const links = [];
  const body = [];
  for (const line of lines) {
    const match = linkPattern.exec(line);
    if (match) {
      if (match[1] !== 'Unreleased' && match[1] !== version) links.push([match[1], match[2]]);
    } else {
      body.push(line);
    }
  }
  while (body.length && body.at(-1) === '') body.pop();
  const tag = `v${version}`;
  const allLinks = [
    ['Unreleased', `${REPO}/compare/${tag}...HEAD`],
    [version, `${REPO}/releases/tag/${tag}`],
    ...links,
  ];
  const next = `${body.join('\n')}\n\n${allLinks.map(([label, url]) => `[${label}]: ${url}`).join('\n')}\n`;
  writeFileSync(changelog, next);
}

export function releaseNotes(version) {
  const lines = readFileSync(file('CHANGELOG.md'), 'utf8').split(/\r?\n/);
  const heading = new RegExp(`^## \\[${escapeRegExp(version)}\\]`);
  const start = lines.findIndex((line) => heading.test(line));
  if (start < 0) return '';
  const body = [];
  let index = start + 1;
  for (; index < lines.length && !lines[index].startsWith('## ['); index++) body.push(lines[index]);
  // The most recent entry above this one is the previous release for the compare link.
  let previous = null;
  for (let cursor = start - 1; cursor >= 0; cursor--) {
    const match = /^## \[([^\]]+)\]/.exec(lines[cursor]);
    if (match && match[1] !== 'Unreleased') {
      previous = match[1];
      break;
    }
  }
  const text = body
    .map((line) => line.replace(/^\[[^\]]+\]:\s*\S+$/g, ''))
    .join('\n')
    .trim();
  if (!text) return '';
  return previous ? `${text}\n\n**Full Changelog**: ${REPO}/compare/v${previous}...v${version}` : text;
}

function changelogIssue(version) {
  const text = readFileSync(file('CHANGELOG.md'), 'utf8');
  const tag = `v${version}`;
  const heading = new RegExp(`^## \\[${escapeRegExp(version)}\\] - \\d{4}-\\d{2}-\\d{2}`, 'm');
  if (!heading.test(text)) return `CHANGELOG.md has no "## [${version}] - YYYY-MM-DD" section`;
  if (!text.includes(`[Unreleased]: ${REPO}/compare/${tag}...HEAD`))
    return `CHANGELOG.md has no [Unreleased] link comparing ${tag}...HEAD`;
  if (!text.includes(`[${version}]: ${REPO}/releases/tag/${tag}`))
    return `CHANGELOG.md has no [${version}] link to ${tag}`;
  return null;
}

function git(args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

export function createTag(version, { push = false } = {}) {
  const tag = `v${version}`;
  const status = git(['status', '--porcelain']);
  if (status) {
    throw new Error('The working tree has uncommitted changes. Commit them before tagging.');
  }
  const head = git(['rev-parse', 'HEAD']);
  const existing = git(['tag', '--list', tag]);
  if (existing) {
    const target = git(['rev-list', '-n', '1', tag]);
    if (target !== head) {
      throw new Error(`Tag ${tag} already points to ${target.slice(0, 12)}, not HEAD ${head.slice(0, 12)}.`);
    }
    console.log(`Tag ${tag} already exists at HEAD.`);
  } else {
    git(['tag', '-a', tag, '-m', `Lumetally ${version}`]);
    console.log(`Created annotated tag ${tag}.`);
  }
  if (push) {
    git(['push', 'origin', tag]);
    console.log(`Pushed ${tag} to origin.`);
  }
}

const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;

export function parse(version) {
  const match = SEMVER.exec(version);
  if (!match) throw new Error(`Invalid SemVer version: "${version}"`);
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ?? null,
    build: match[5] ?? null,
  };
}

export function bump(version, kind, preid) {
  const { major, minor, patch, prerelease } = parse(version);
  switch (kind) {
    case 'patch':
      if (prerelease) return `${major}.${minor}.${patch}`;
      return `${major}.${minor}.${patch + 1}`;
    case 'minor':
      return `${major}.${minor + 1}.0`;
    case 'major':
      return `${major + 1}.0.0`;
    case 'prerelease': {
      const existing = prerelease ? prerelease.split('.') : [];
      const numeric = existing.length > 0 && /^\d+$/.test(existing.at(-1));
      const parts = numeric ? existing.slice(0, -1) : existing;
      const id = preid ?? (parts.length ? parts.join('.') : 'beta');
      if (!parts.length || parts.join('.') !== id) {
        return `${major}.${minor}.${patch}-${id}.1`;
      }
      const next = numeric ? Number(existing.at(-1)) + 1 : 1;
      return `${major}.${minor}.${patch}-${id}.${next}`;
    }
    default:
      throw new Error(`Unknown bump kind: ${kind}`);
  }
}

function readJson(...parts) {
  return JSON.parse(readFileSync(file(...parts), 'utf8'));
}
function replaceVersion(text, version, label) {
  const pattern = /("version"\s*:\s*")[^"]+(")/;
  if (!pattern.test(text)) throw new Error(`Could not locate ${label} version`);
  return text.replace(pattern, `$1${version}$2`);
}
const crateNames = ['lumetally', 'lumetally-core', 'lumetally-collector'];

function readLockVersion(text, name) {
  const block = new RegExp(`\\[\\[package\\]\\]\\r?\\nname = "${name}"\\r?\\nversion = "([^"]+)"`);
  const match = block.exec(text);
  if (!match) throw new Error(`Could not locate ${name} in Cargo.lock`);
  return match[1];
}

function currentVersions() {
  const pkg = readJson('package.json');
  const cargo = readFileSync(file('Cargo.toml'), 'utf8');
  const cargoLock = readFileSync(file('Cargo.lock'), 'utf8');
  const tauri = readJson('src-tauri', 'tauri.conf.json');
  const workspace = /\[workspace\.package\][\s\S]*?^version = "([^"]+)"/m.exec(cargo);
  return {
    'package.json': pkg.version,
    'Cargo.toml ([workspace.package])': workspace?.[1],
    'Cargo.lock': crateNames.map((name) => `${name}=${readLockVersion(cargoLock, name)}`).join(', '),
    'src-tauri/tauri.conf.json': tauri.version,
  };
}

function writeVersion(version) {
  parse(version);
  const pkg = readFileSync(file('package.json'), 'utf8');
  writeFileSync(file('package.json'), replaceVersion(pkg, version, 'package.json'));

  const cargo = readFileSync(file('Cargo.toml'), 'utf8');
  const nextCargo = cargo.replace(/(\[workspace\.package\][\s\S]*?^version = ")[^"]+(")/m, `$1${version}$2`);
  if (nextCargo === cargo && !cargo.includes(`\nversion = "${version}"\n`)) {
    throw new Error('Could not locate [workspace.package] version in Cargo.toml');
  }
  writeFileSync(file('Cargo.toml'), nextCargo);

  let cargoLock = readFileSync(file('Cargo.lock'), 'utf8');
  for (const name of crateNames) {
    const pattern = new RegExp(`(\\[\\[package\\]\\]\\r?\\nname = "${name}"\\r?\\nversion = ")[^"]+(")`);
    const match = pattern.exec(cargoLock);
    if (!match) throw new Error(`Could not locate ${name} in Cargo.lock`);
    cargoLock =
      cargoLock.slice(0, match.index) +
      match[0].replace(pattern, `$1${version}$2`) +
      cargoLock.slice(match.index + match[0].length);
  }
  writeFileSync(file('Cargo.lock'), cargoLock);

  const tauri = readFileSync(file('src-tauri', 'tauri.conf.json'), 'utf8');
  writeFileSync(file('src-tauri', 'tauri.conf.json'), replaceVersion(tauri, version, 'src-tauri/tauri.conf.json'));

  updateChangelog(version);
}

function check(tag) {
  const versions = currentVersions();
  const expected = versions['package.json'];
  let ok = true;
  if (!expected) {
    console.error('package.json has no version.');
    return false;
  }
  for (const [label, value] of Object.entries(versions)) {
    if (label === 'Cargo.lock') continue;
    if (value !== expected) {
      console.error(`Version mismatch: ${label} is "${value}", expected "${expected}"`);
      ok = false;
    }
  }
  for (const entry of versions['Cargo.lock'].split(', ')) {
    if (entry !== `${entry.split('=')[0]}=${expected}`) {
      console.error(`Version mismatch: Cargo.lock ${entry}, expected ${expected}`);
      ok = false;
    }
  }
  const changelog = changelogIssue(expected);
  if (changelog) {
    console.error(changelog);
    ok = false;
  }
  if (tag) {
    const expectedTag = `v${expected}`;
    if (tag !== expectedTag) {
      console.error(`Tag "${tag}" does not match package version (${expectedTag}).`);
      ok = false;
    }
  }
  if (ok) console.log(`Version OK: ${expected}${tag ? ` (tag ${tag})` : ''}`);
  return ok;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const [command, ...args] = process.argv.slice(2);
  try {
    if (command === 'set') {
      const version = args[0];
      if (!version) throw new Error('Usage: node scripts/version.mjs set <semver>');
      writeVersion(version);
      if (!check()) process.exit(1);
      console.log(`Updated all manifests to ${version}.`);
    } else if (command === 'bump') {
      const kind = args[0];
      if (!['patch', 'minor', 'major', 'prerelease'].includes(kind)) {
        throw new Error('Usage: node scripts/version.mjs bump patch|minor|major|prerelease [preid]');
      }
      const current = readJson('package.json').version;
      const next = bump(current, kind, args[1]);
      writeVersion(next);
      if (!check()) process.exit(1);
      console.log(`Bumped ${current} -> ${next}.`);
    } else if (command === 'tag') {
      if (!check()) process.exit(1);
      const version = readJson('package.json').version;
      createTag(version, { push: args.includes('--push') });
    } else if (command === 'notes') {
      const version = args[0] ?? readJson('package.json').version;
      const notes = releaseNotes(version);
      if (!notes) throw new Error(`CHANGELOG.md has no notes for ${version}`);
      process.stdout.write(notes);
    } else if (command === 'check') {
      let tag;
      const index = args.indexOf('--tag');
      if (index !== -1) tag = args[index + 1];
      if (!check(tag)) process.exit(1);
    } else {
      console.error(
        'Usage: node scripts/version.mjs <set <version> | bump <kind> [preid] | tag [--push] | notes [version] | check [--tag vX.Y.Z]>',
      );
      process.exit(1);
    }
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
