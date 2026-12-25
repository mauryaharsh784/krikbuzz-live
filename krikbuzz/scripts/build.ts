import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { build, transform } from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = `${root}web/dist`;
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
cpSync(`${root}web/public`, dist, { recursive: true });

const hash = (s: string | Uint8Array) => createHash('sha256').update(s).digest('hex').slice(0, 10);
const js = await build({ entryPoints: [`${root}web/src/main.tsx`], bundle: true, minify: true, format: 'esm', jsx: 'automatic', target: 'es2022', write: false, define: { 'process.env.NODE_ENV': '"production"' }, legalComments: 'none' });
const jsName = `app-${hash(js.outputFiles[0]!.contents)}.js`;
writeFileSync(`${dist}/${jsName}`, js.outputFiles[0]!.contents);
const css = (await transform(readFileSync(`${root}web/src/styles.css`, 'utf8'), { loader: 'css', minify: true })).code;
const cssName = `app-${hash(css)}.css`;
writeFileSync(`${dist}/${cssName}`, css);
writeFileSync(`${dist}/index.html`, readFileSync(`${root}web/index.html`, 'utf8').replace('__JS__', jsName).replace('__CSS__', cssName));
const shell = ['/index.html', `/${jsName}`, `/${cssName}`, '/theme.js', '/manifest.webmanifest', '/ground.svg', '/icon.svg', '/icon-192.png', ...readdirSync(`${dist}/fonts`).filter((f) => f.endsWith('.otf')).map((f) => `/fonts/${f}`)];
writeFileSync(`${dist}/sw.js`, readFileSync(`${root}web/src/sw.js`, 'utf8').replace('__VERSION__', hash(jsName + cssName)).replace('__SHELL__', JSON.stringify(shell)));
console.log(`built ${jsName} (${Math.round(js.outputFiles[0]!.contents.length / 1024)} kB), ${cssName}`);
