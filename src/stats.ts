import type { Grade } from './scheduler.ts';

/** What happened on one learning day. Stored per day key (YYYY-MM-DD) in data.json. */
export interface DayStats {
	/** All answers given that day. */
	reviews: number;
	/** Answers rated Hard, Good or Easy. */
	correct: number;
	/** Answers rated Again. */
	wrong: number;
	/** Cards seen for the first time. */
	new: number;
}

export type History = Record<string, DayStats>;

export function emptyDay(): DayStats {
	return { reviews: 0, correct: 0, wrong: 0, new: 0 };
}

export function recordAnswer(history: History, day: string, grade: Grade, isNew: boolean, sign: 1 | -1 = 1): void {
	const d = (history[day] ??= emptyDay());
	d.reviews = Math.max(0, d.reviews + sign);
	if (grade === 1) d.wrong = Math.max(0, d.wrong + sign);
	else d.correct = Math.max(0, d.correct + sign);
	if (isNew) d.new = Math.max(0, d.new + sign);
	if (d.reviews === 0) delete history[day];
}

/** Local calendar date for a day key, at noon (safe across DST changes). */
export function parseDayKey(key: string): Date {
	const [y, m, d] = key.split('-').map(Number);
	return new Date(y, m - 1, d, 12);
}

export function toDayKey(date: Date): string {
	const m = String(date.getMonth() + 1).padStart(2, '0');
	const d = String(date.getDate()).padStart(2, '0');
	return `${date.getFullYear()}-${m}-${d}`;
}

export function addDays(date: Date, n: number): Date {
	const d = new Date(date);
	d.setDate(d.getDate() + n);
	return d;
}

export interface SeriesPoint extends DayStats {
	day: string;
}

/** One point per calendar day, oldest first, ending with `today` (inclusive). */
export function dailySeries(history: History, today: string, days: number): SeriesPoint[] {
	const end = parseDayKey(today);
	const out: SeriesPoint[] = [];
	for (let i = days - 1; i >= 0; i--) {
		const key = toDayKey(addDays(end, -i));
		out.push({ day: key, ...(history[key] ?? emptyDay()) });
	}
	return out;
}

/** Days in a row with at least one answer, ending today (or yesterday, if today is still open). */
export function currentStreak(history: History, today: string): number {
	let d = parseDayKey(today);
	if (!history[today]?.reviews) d = addDays(d, -1);
	let streak = 0;
	while (history[toDayKey(d)]?.reviews) {
		streak++;
		d = addDays(d, -1);
	}
	return streak;
}

export function longestStreak(history: History): number {
	const keys = Object.keys(history)
		.filter((k) => history[k].reviews > 0)
		.sort();
	let best = 0;
	let run = 0;
	let prev: string | null = null;
	for (const k of keys) {
		run = prev && toDayKey(addDays(parseDayKey(prev), 1)) === k ? run + 1 : 1;
		best = Math.max(best, run);
		prev = k;
	}
	return best;
}

export function totals(points: DayStats[]): DayStats {
	const t = emptyDay();
	for (const p of points) {
		t.reviews += p.reviews;
		t.correct += p.correct;
		t.wrong += p.wrong;
		t.new += p.new;
	}
	return t;
}

export interface HeatCell {
	day: string;
	/** 0 = Monday … 6 = Sunday */
	weekday: number;
	week: number;
	count: number;
	/** 0 = nothing, 1–4 = increasing intensity */
	level: 0 | 1 | 2 | 3 | 4;
	future: boolean;
}

/**
 * Calendar grid of whole weeks (Monday first) covering roughly the last `weeks` weeks,
 * ending with the week that contains `today`.
 */
export function heatmapCells(history: History, today: string, weeks = 53): HeatCell[] {
	const end = parseDayKey(today);
	const weekdayOfToday = (end.getDay() + 6) % 7;
	const start = addDays(end, -weekdayOfToday - (weeks - 1) * 7);
	const cells: HeatCell[] = [];
	let max = 0;
	for (let w = 0; w < weeks; w++) {
		for (let wd = 0; wd < 7; wd++) {
			const date = addDays(start, w * 7 + wd);
			const day = toDayKey(date);
			const count = history[day]?.reviews ?? 0;
			const future = date > end;
			if (!future) max = Math.max(max, count);
			cells.push({ day, weekday: wd, week: w, count, level: 0, future });
		}
	}
	for (const c of cells) c.level = heatLevel(c.count, max);
	return cells;
}

function heatLevel(count: number, max: number): HeatCell['level'] {
	if (count <= 0 || max <= 0) return 0;
	const r = count / max;
	if (r <= 0.25) return 1;
	if (r <= 0.5) return 2;
	if (r <= 0.75) return 3;
	return 4;
}

/** Axis scale with `ticks` even, round steps (1, 2, 5 × 10^n) that covers `value`. */
export function niceScale(value: number, ticks = 4): { max: number; step: number } {
	const raw = Math.max(1, value) / ticks;
	const exp = 10 ** Math.floor(Math.log10(raw));
	const step = [1, 2, 5, 10].map((m) => m * exp).find((s) => s >= raw && Number.isInteger(s)) ?? Math.ceil(raw);
	return { max: step * ticks, step };
}
