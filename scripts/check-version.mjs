#!/usr/bin/env node
// Fails when package.json, src/pluginConfig.ts and (optionally) the release tag disagree.
import { readFileSync } from 'node:fs';

const pkgVersion = JSON.parse(readFileSync('package.json', 'utf8')).version;
const configSrc = readFileSync('src/pluginConfig.ts', 'utf8');
const match = configSrc.match(/version:\s*'([^']+)'/);
const configVersion = match?.[1];
const problems = [];

if (!configVersion) problems.push('Could not find version in src/pluginConfig.ts');
else if (configVersion !== pkgVersion) {
  problems.push(`package.json is ${pkgVersion} but src/pluginConfig.ts is ${configVersion}`);
}

const ref = process.env.GITHUB_REF ?? '';
if (ref.startsWith('refs/tags/')) {
  const tag = ref.slice('refs/tags/'.length);
  if (tag !== `v${pkgVersion}`) problems.push(`Tag ${tag} does not match package version v${pkgVersion}`);
}

if (problems.length) {
  for (const p of problems) console.error(`check-version: ${p}`);
  process.exit(1);
}
console.log(`check-version: ${pkgVersion} OK`);
