import { partitionListings } from '../scripts/lib/quarantine.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { matchVenue, requiresCommunityClub, buildListing } from '../scripts/lib/telegram-parser.mjs';
import { health } from '../scripts/ingestion-health.mjs';

const catalog = ['badminton-venues', 'venue-overrides', 'sportsg-badminton-census']
  .flatMap((name) => JSON.parse(readFileSync(new URL(`../data/${name}.json`, import.meta.url))));

test('every explicit club alias resolves to a club or stays out of the active feed', () => {
  const names = new Set(catalog.flatMap((v) => [v.canonicalName, ...v.aliases]).filter(requiresCommunityClub));
  assert.ok(names.size > 100);
  for (const name of names) {
    for (const text of [name, `Location: ${name}\n13 Jan 2027 7-8pm`, `13 Jan 2027 7-8pm ${name}`]) {
      const match = matchVenue(text, catalog);
      if (match.status === 'deterministic') assert.equal(match.venue.kind, 'community_club', text);
      else assert.equal(match.venue?.lat, undefined, text);
    }
  }
});

test('a census-only club cannot displace a valid sibling', () => {
  const venues = [...catalog, { id: 'synthetic:court', canonicalName: 'Example Valley CC',
    aliases: [], kind: 'badminton_court', lat: 1.3, lng: 103.8 }];
  const message = { messageId: 'synthetic-split', postedAt: '2027-01-10T00:00:00Z', text: '' };
  const rows = ['Example Valley CC', 'Bedok CC'].map((name, listingIndex) =>
    buildListing(message, venues, { now: new Date(message.postedAt), partCount: 2, listingIndex,
      listingText: `Venue: ${name}\n13 Jan 2027 7-8pm` }).listing);
  assert.deepEqual(rows.map((row) => row.status), ['incomplete', 'active']);
  assert.equal(rows[0].lat, undefined);
  assert.equal(rows[1].venueId, 'onepa:bedok-cc');
});

test('health distinguishes quiet cycles, repeated failures, stale ingestion and unpublished data', () => {
  const now = Date.parse('2027-01-10T00:00:00Z');
  const ok = { at: new Date(now).toISOString(), event: 'complete', changed: false };
  const failures = Array(3).fill({ event: 'failed' });
  assert.deepEqual(health([ok], now, true), []);
  assert.match(health([ok, ...failures], now, true).join(), /three consecutive/);
  assert.match(health([ok], now + 21 * 60_000, true).join(), /20 minutes/);
  assert.match(health([ok], now, false).join(), /differs/);
  assert.deepEqual(health([...failures, ok], now, true), []);
});

test('isolate malformed parts before deduplication and stop on catalog corruption', () => {
  const valid = { listing: { status: 'active' }, issues: [] };
  const ambiguous = { listing: { status: 'active' }, issues: [{ field: 'time' }] };
  const invalid = { failure: { failures: [{ code: 'MALFORMED_VENUE_NAME' }] } };
  const validate = (part) => part.failure;
  const fatal = (message) => new Error(message);
  const { accepted, quarantined } = partitionListings([invalid, valid, ambiguous], validate, fatal);
  assert.deepEqual(accepted.map((part) => part.listing.status), ['active', 'incomplete']);
  assert.deepEqual(quarantined, [invalid.failure]);
  invalid.failure.failures.push({ code: 'VENUE_COORDINATE_MISMATCH' });
  assert.throws(() => partitionListings([valid, invalid], validate, fatal), /coordinate mapping/);
});
