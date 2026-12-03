import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CardScheduler, State, deserializeCard, serializeCard } from '../src/scheduler.ts';
import { formatInterval } from '../src/time.ts';

test('cards survive a JSON round-trip and can be reviewed again', async () => {
	const s = await CardScheduler.create({ desiredRetention: 0.9, maximumInterval: 36500 });
	const now = new Date('2026-12-03T10:00:00Z');
	const first = s.review(s.newCard(now), 3, now);
	const stored = JSON.parse(JSON.stringify(serializeCard(first)));
	const later = new Date(first.dueAt.getTime() + 60_000);
	const second = s.review(deserializeCard(stored), 3, later);
	assert.equal(second.state, State.Review);
	assert.ok(second.dueAt > first.dueAt);
	assert.equal(second.reps, 2);
});

test('preview orders intervals Again < Hard <= Good <= Easy', async () => {
	const s = await CardScheduler.create({ desiredRetention: 0.9, maximumInterval: 36500 });
	const now = new Date('2026-12-03T10:00:00Z');
	const p = s.preview(s.newCard(now), now);
	assert.ok(p[1] < p[2] && p[2] <= p[3] && p[3] <= p[4]);
});

test('interval labels', () => {
	const t = new Date('2026-12-03T10:00:00Z');
	const at = (ms: number) => new Date(t.getTime() + ms);
	assert.equal(formatInterval(t, at(10 * 60_000)), '10 Min');
	assert.equal(formatInterval(t, at(3 * 3600_000)), '3 Std');
	assert.equal(formatInterval(t, at(6 * 86400_000)), '6 T');
	assert.equal(formatInterval(t, at(45 * 86400_000)), '1,5 Mon');
	assert.equal(formatInterval(t, at(730 * 86400_000)), '2 J');
});
