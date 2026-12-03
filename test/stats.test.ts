import assert from 'node:assert/strict';
import { test } from 'node:test';
import { currentStreak, dailySeries, heatmapCells, longestStreak, niceScale, recordAnswer, type History } from '../src/stats.ts';

test('answers are counted and undo removes them again', () => {
	const h: History = {};
	recordAnswer(h, '2026-12-03', 3, true);
	recordAnswer(h, '2026-12-03', 1, false);
	assert.deepEqual(h['2026-12-03'], { reviews: 2, correct: 1, wrong: 1, new: 1 });
	recordAnswer(h, '2026-12-03', 1, false, -1);
	recordAnswer(h, '2026-12-03', 3, true, -1);
	assert.equal(h['2026-12-03'], undefined);
});

test('daily series fills gaps with zeros', () => {
	const h: History = { '2026-12-01': { reviews: 5, correct: 4, wrong: 1, new: 2 } };
	const s = dailySeries(h, '2026-12-03', 5);
	assert.deepEqual(s.map((p) => [p.day, p.reviews]), [
		['2026-11-29', 0], ['2026-11-30', 0], ['2026-12-01', 5], ['2026-12-02', 0], ['2026-12-03', 0],
	]);
});

test('streaks', () => {
	const d = { reviews: 1, correct: 1, wrong: 0, new: 0 };
	const h: History = { '2026-11-28': d, '2026-11-29': d, '2026-11-30': d, '2026-12-02': d, '2026-12-03': d };
	assert.equal(currentStreak(h, '2026-12-03'), 2);
	assert.equal(currentStreak(h, '2026-12-04'), 2); // today still open
	assert.equal(currentStreak(h, '2026-12-05'), 0);
	assert.equal(longestStreak(h), 3);
});

test('heatmap: whole Monday-first weeks ending this week, levels relative to max', () => {
	const h: History = { '2026-12-03': { reviews: 40, correct: 0, wrong: 0, new: 0 }, '2026-12-02': { reviews: 5, correct: 0, wrong: 0, new: 0 } };
	const cells = heatmapCells(h, '2026-12-03', 53);
	assert.equal(cells.length, 53 * 7);
	assert.equal(cells[0].weekday, 0);
	const thu = cells.find((c) => c.day === '2026-12-03')!;
	assert.equal(thu.weekday, 3); // Thursday
	assert.equal(thu.week, 52);
	assert.equal(thu.level, 4);
	assert.equal(cells.find((c) => c.day === '2026-12-02')!.level, 1);
	assert.ok(cells.find((c) => c.day === '2026-12-06')!.future);
});

test('nice axis scale', () => {
	assert.deepEqual(niceScale(0), { max: 4, step: 1 });
	assert.deepEqual(niceScale(37), { max: 40, step: 10 });
	assert.deepEqual(niceScale(130), { max: 200, step: 50 });
});
