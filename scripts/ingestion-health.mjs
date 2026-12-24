import { open, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';

export function health(events, now, published) {
  const runs = events.filter(({ event, dryRun }) => !dryRun && ['failed', 'complete', 'publish_blocked'].includes(event));
  const last = runs.findLast((run) => run.event === 'complete' && !run.publishBlocked);
  const alerts = [];
  if (runs.length >= 3 && runs.slice(-3).every((run) => run !== last)) alerts.push('three consecutive ingestion failures');
  if (!last || !(now - Date.parse(last.at) <= 20 * 60_000)) alerts.push('no successful cycle in 20 minutes');
  if (!published) alerts.push('local feed differs from last successful publication');
  return alerts;
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const file = await open('work/production-ingestion.jsonl');
  const size = (await file.stat()).size;
  const buffer = Buffer.alloc(Math.min(size, 1024 * 1024));
  await file.read(buffer, 0, buffer.length, size - buffer.length);
  await file.close();
  const lines = buffer.toString().split('\n');
  if (size > buffer.length) lines.shift();
  const events = lines.filter(Boolean).map((line) => JSON.parse(line));
  const receipt = JSON.parse(await readFile('work/published-feed.json', 'utf8'));
  const digest = createHash('sha256').update(await readFile('data/telegram-listings.json')).digest('hex');
  const alerts = health(events, Date.now(), receipt.digest === digest);
  console.log(JSON.stringify({ alerts }));
  if (alerts.length) process.exitCode = 1;
}
