import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
const isLint = process.argv.includes('--lint');

const jsDirs = ['js', 'worker/src', 'scripts'];
const rootJsFiles = ['server.js', 'service-worker.js'];
const jsonFiles = ['package.json', 'metadata.json', 'manifest.webmanifest'];

function collectJs(dir) {
  const full = path.join(root, dir);
  if (!fs.existsSync(full)) return [];
  const results = [];
  for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectJs(rel));
    } else if (entry.name.endsWith('.js')) {
      results.push(rel);
    }
  }
  return results;
}

const filesToCheck = [
  ...rootJsFiles.filter((f) => fs.existsSync(path.join(root, f))),
  ...jsDirs.flatMap(collectJs),
];

let errors = 0;

for (const file of filesToCheck) {
  const abs = path.join(root, file);
  try {
    execFileSync(process.execPath, ['--check', abs], { stdio: 'pipe' });
  } catch (err) {
    console.error(`[SYNTAX ERROR] ${file}:`);
    console.error(err.stderr?.toString() || err.message);
    errors++;
  }

  if (isLint) {
    const src = fs.readFileSync(abs, 'utf8');
    // Verify relative ES imports resolve to existing files
    const importRe = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"](\.[^'"]+)['"]/g;
    let m;
    while ((m = importRe.exec(src)) !== null) {
      const target = path.resolve(path.dirname(abs), m[1]);
      if (!fs.existsSync(target)) {
        console.error(`[IMPORT ERROR] ${file}: cannot resolve "${m[1]}"`);
        errors++;
      }
    }
  }
}

for (const jf of jsonFiles) {
  const abs = path.join(root, jf);
  if (!fs.existsSync(abs)) {
    console.error(`[MISSING FILE] ${jf}`);
    errors++;
    continue;
  }
  try {
    JSON.parse(fs.readFileSync(abs, 'utf8'));
  } catch (err) {
    console.error(`[JSON ERROR] ${jf}: ${err.message}`);
    errors++;
  }
}

const requiredFiles = [
  'index.html',
  'style.css',
  'worker/wrangler.toml',
  'worker/migrations/0001_init.sql',
  'icons/icon.svg',
  'icons/pwa-192x192.png',
  'icons/pwa-512x512.png',
  'icons/pwa-maskable-512x512.png',
  'icons/apple-touch-icon.png',
];

for (const rf of requiredFiles) {
  if (!fs.existsSync(path.join(root, rf))) {
    console.error(`[MISSING ASSET] ${rf}`);
    errors++;
  }
}

if (errors > 0) {
  console.error(`\nVerification failed with ${errors} error(s).`);
  process.exit(1);
}

console.log(
  `Verified ${filesToCheck.length} JS modules, ${jsonFiles.length} manifests, and ${requiredFiles.length} required assets (${isLint ? 'lint' : 'build'}).`
);
