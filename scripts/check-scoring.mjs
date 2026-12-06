#!/usr/bin/env node
/**
 * Guards the vendored copy of FlightScore `packages/scoring-core` in src/lib/scoring/.
 *
 * - Always: each vendored file must match the SHA-256 recorded in src/lib/scoring/SOURCE.json,
 *   so a local edit cannot silently fork the scoring contract.
 * - When SCORING_CORE_DIR points at a FlightScore checkout's packages/scoring-core/src
 *   (CI does this when the FLIGHTSCORE_REPO_TOKEN secret is set), each vendored file must
 *   also be byte-identical to upstream.
 *
 * After an intentional re-sync from upstream, run `npm run check:scoring -- --update`.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = 'src/lib/scoring';
const MANIFEST = join(DIR, 'SOURCE.json');
const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const update = process.argv.includes('--update');
const problems = [];

for (const file of Object.keys(manifest.files)) {
  const local = readFileSync(join(DIR, file));
  if (update) {
    manifest.files[file] = sha(local);
  } else if (sha(local) !== manifest.files[file]) {
    problems.push(`${file} differs from the recorded scoring-core copy (edit upstream, then re-sync)`);
  }
}

const upstream = process.env.SCORING_CORE_DIR;
if (upstream) {
  for (const file of Object.keys(manifest.files)) {
    const upstreamPath = join(upstream, file);
    if (!existsSync(upstreamPath)) {
      problems.push(`${file} no longer exists in scoring-core (${upstreamPath})`);
      continue;
    }
    if (sha(readFileSync(upstreamPath)) !== sha(readFileSync(join(DIR, file)))) {
      problems.push(`${file} has drifted from upstream scoring-core — copy it over and run with --update`);
    }
  }
}

if (update) {
  writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log('check-scoring: manifest updated');
} else if (problems.length) {
  for (const p of problems) console.error(`check-scoring: ${p}`);
  process.exit(1);
} else {
  console.log(`check-scoring: ${Object.keys(manifest.files).length} files OK${upstream ? ' (matched upstream)' : ''}`);
}
