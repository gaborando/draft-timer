#!/usr/bin/env node
/* Writes public/version.json from git + package.json.
   Run automatically before every `firebase deploy` (see firebase.json predeploy),
   so what the page shows is always what was actually deployed. */
import { execSync } from 'child_process';
import { readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function git(args, fallback = '') {
  try {
    return execSync(`git ${args}`, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return fallback;
  }
}

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const commit = git('rev-parse --short HEAD', 'unknown');
const dirty = git('status --porcelain public scripts package.json firebase.json') !== '';

const info = {
  version: pkg.version,
  commit: commit + (dirty ? '+dirty' : ''),
  commitDate: git('log -1 --format=%cI', ''),
  builtAt: new Date().toISOString(),
};

writeFileSync(join(root, 'public/version.json'), JSON.stringify(info, null, 2) + '\n');
console.log(`stamped v${info.version} ${info.commit} (${info.builtAt})`);
