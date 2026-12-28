import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(new URL('../package.json', import.meta.url)));
const dist = path.join(root, 'dist');

const skip = new Set(['.git', 'node_modules', 'dist', '.next']);

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (skip.has(entry.name)) continue;
    const src = path.join(from, entry.name);
    const dest = path.join(to, entry.name);
    if (entry.isDirectory()) copyDir(src, dest);
    else fs.copyFileSync(src, dest);
  }
}

function writeConfig(targetDir) {
  const brands = JSON.parse(fs.readFileSync(path.join(root, 'brands.json'), 'utf8'));
  const config = {
    supabaseUrl: process.env.SUPABASE_URL || process.env.POSTING_URL || '',
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY || process.env.POSTING_ANON_KEY || '',
    publicMediaBase: process.env.PUBLIC_MEDIA_BASE || '',
    brands,
  };
  fs.writeFileSync(
    path.join(targetDir, 'config.js'),
    'window.CF_CONFIG = ' + JSON.stringify(config, null, 2) + ';\n',
  );
}

fs.rmSync(dist, { recursive: true, force: true });
copyDir(root, dist);
writeConfig(root);
writeConfig(dist);
console.log('Built Content Factory into dist/');
