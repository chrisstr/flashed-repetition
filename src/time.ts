/** The learning day starts at 4:00 local time, so late-night sessions count as "today". */
const DAY_START_HOUR = 4;

export function dayStart(now: Date): Date {
	const d = new Date(now);
	if (d.getHours() < DAY_START_HOUR) d.setDate(d.getDate() - 1);
	d.setHours(DAY_START_HOUR, 0, 0, 0);
	return d;
}

export function nextDayStart(now: Date): Date {
	const d = dayStart(now);
	d.setDate(d.getDate() + 1);
	return d;
}

export function dayKey(now: Date): string {
	const d = dayStart(now);
	const m = String(d.getMonth() + 1).padStart(2, '0');
	const day = String(d.getDate()).padStart(2, '0');
	return `${d.getFullYear()}-${m}-${day}`;
}

/** Short German interval label: "1 Min", "10 Min", "3 Std", "6 T", "2 Mon", "1,5 J". */
export function formatInterval(from: Date, to: Date): string {
	const minutes = Math.max(0, (to.getTime() - from.getTime()) / 60000);
	if (minutes < 1) return '<1 Min';
	if (minutes < 60) return `${Math.round(minutes)} Min`;
	const hours = minutes / 60;
	if (hours < 24) return `${Math.round(hours)} Std`;
	const days = hours / 24;
	if (days < 30) return `${Math.round(days)} T`;
	if (days < 365) return `${formatNumber(days / 30)} Mon`;
	return `${formatNumber(days / 365)} J`;
}

function formatNumber(n: number): string {
	const r = Math.round(n * 10) / 10;
	return Number.isInteger(r) ? String(r) : r.toFixed(1).replace('.', ',');
}
