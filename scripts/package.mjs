import { mkdir, copyFile, readFile } from 'node:fs/promises';

const manifest = JSON.parse(await readFile('manifest.json', 'utf8'));
const { version } = JSON.parse(await readFile('package.json', 'utf8'));
const versions = JSON.parse(await readFile('versions.json', 'utf8'));
if (manifest.version !== version || versions[version] !== manifest.minAppVersion) {
  throw new Error('Keep package.json, manifest.json, and versions.json versions in sync.');
}
const destination = `dist/${manifest.id}`;
await mkdir(destination, { recursive: true });
for (const file of ['main.js', 'manifest.json']) {
  await copyFile(file, `${destination}/${file}`);
}
console.log(`Installable plugin: ${destination}/`);
