/**
 * Make one Windows .exe that holds the whole app.
 *
 *   npm run build:exe
 *
 * Steps:
 *   1. build the web app into dist/
 *   2. pack the server into one CommonJS file
 *   3. pack dist/ as files inside the exe (a Node "single executable application")
 *   4. write release/MyCourt.exe
 *
 * The exe copies the packed files into %LOCALAPPDATA%\my-court on the first
 * start, keeps the case database in %APPDATA%\my-court, and opens the browser.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(here, '..');
const workDir = path.join(rootDir, '.exe-build');
const distDir = path.join(rootDir, 'dist');
const releaseDir = path.join(rootDir, 'release');
const exeFile = path.join(releaseDir, 'MyCourt.exe');
const nodeExe = process.execPath;

const step = (text) => console.log(`\n== ${text}`);

/** Run a command. A shell is needed for npm on Windows, but it breaks paths with spaces. */
const run = (command, args, useShell = false) =>
  execFileSync(command, args, { cwd: rootDir, stdio: 'inherit', shell: useShell });

const walk = (dir, base = dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full, base) : [path.relative(base, full).split(path.sep).join('/')];
  });

step('1/4 Build the web app');
run('npm', ['run', 'build'], true);

if (!fs.existsSync(path.join(distDir, 'index.html'))) {
  throw new Error('dist/index.html is missing after the build.');
}

step('2/4 Pack the server');
fs.rmSync(workDir, { recursive: true, force: true });
fs.mkdirSync(workDir, { recursive: true });
const serverFile = path.join(workDir, 'server.cjs');
await esbuild.build({
  entryPoints: [path.join(rootDir, 'server', 'index.mjs')],
  outfile: serverFile,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['vite'],
  define: { 'import.meta.url': 'undefined' },
  logLevel: 'warning',
});

step('3/4 Pack the app files');
const files = walk(distDir);
const manifest = files.map((name, index) => [name, `f${index}`]);
const assets = { manifest: path.join(workDir, 'manifest.json') };
fs.writeFileSync(assets.manifest, JSON.stringify(manifest));
files.forEach((name, index) => {
  assets[`f${index}`] = path.join(distDir, name);
});
const seaConfigFile = path.join(workDir, 'sea-config.json');
fs.writeFileSync(
  seaConfigFile,
  JSON.stringify(
    {
      main: serverFile,
      output: path.join(workDir, 'sea-prep.blob'),
      disableExperimentalSEAWarning: true,
      useSnapshot: false,
      useCodeCache: true,
      assets,
    },
    null,
    2,
  ),
);
run(nodeExe, ['--experimental-sea-config', seaConfigFile]);

step('4/4 Write the .exe');
fs.rmSync(releaseDir, { recursive: true, force: true });
fs.mkdirSync(releaseDir, { recursive: true });
fs.copyFileSync(nodeExe, exeFile);
const postject = path.join(rootDir, 'node_modules', 'postject', 'dist', 'cli.js');
run(nodeExe, [
  postject,
  exeFile,
  'NODE_SEA_BLOB',
  path.join(workDir, 'sea-prep.blob'),
  '--sentinel-fuse',
  'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
]);

fs.rmSync(workDir, { recursive: true, force: true });
const sizeMb = (fs.statSync(exeFile).size / 1024 / 1024).toFixed(0);
console.log(`\nDone: ${path.relative(rootDir, exeFile)} (${sizeMb} MB)`);
console.log('Start it with a double click. Windows may warn about an unknown program.');
