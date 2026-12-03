import { ItemView, type WorkspaceLeaf } from 'obsidian';
import type FlashedRepetitionPlugin from './main.ts';
import { State } from './scheduler.ts';
import {
	currentStreak,
	dailySeries,
	heatmapCells,
	longestStreak,
	niceScale,
	parseDayKey,
	totals,
	type HeatCell,
	type SeriesPoint,
} from './stats.ts';
import { dayKey } from './time.ts';

export const STATS_VIEW_TYPE = 'flashed-repetition-stats';

const SVG_NS = 'http://www.w3.org/2000/svg';
const RANGES = [
	{ days: 30, label: '30 Tage' },
	{ days: 90, label: '90 Tage' },
	{ days: 365, label: '1 Jahr' },
];

/** Line series in fixed order. `falsch` is dashed so it never relies on red vs. green alone. */
const SERIES = [
	{ key: 'reviews', label: 'Gelernt', cls: 'is-total', dash: false },
	{ key: 'correct', label: 'Richtig', cls: 'is-correct', dash: false },
	{ key: 'wrong', label: 'Falsch', cls: 'is-wrong', dash: true },
] as const;

const dateFmt = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'short', year: 'numeric' });
const shortFmt = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'short' });
const monthFmt = new Intl.DateTimeFormat('de-DE', { month: 'short' });
const weekdayFmt = new Intl.DateTimeFormat('de-DE', { weekday: 'short' });

export class StatsView extends ItemView {
	private readonly plugin: FlashedRepetitionPlugin;
	private range = 30;
	private tooltip: HTMLElement | null = null;
	private resizeFrame = 0;

	constructor(leaf: WorkspaceLeaf, plugin: FlashedRepetitionPlugin) {
		super(leaf);
		this.plugin = plugin;
	}

	getViewType(): string {
		return STATS_VIEW_TYPE;
	}

	getDisplayText(): string {
		return 'Lernstatistik';
	}

	override getIcon(): string {
		return 'bar-chart-3';
	}

	override async onOpen(): Promise<void> {
		this.contentEl.addClass('flashed-stats');
		this.register(this.plugin.onChange(() => this.render()));
		this.render();
	}

	override onResize(): void {
		cancelAnimationFrame(this.resizeFrame);
		this.resizeFrame = requestAnimationFrame(() => this.render());
	}

	private render(): void {
		const root = this.contentEl;
		root.empty();
		const history = this.plugin.data.history;
		const today = dayKey(new Date());
		const wrap = root.createDiv({ cls: 'flashed-stats-wrap' });
		this.tooltip = root.createDiv({ cls: 'flashed-tooltip' });

		wrap.createEl('h2', { text: 'Lernstatistik' });
		this.renderTiles(wrap, today);

		const hasData = Object.keys(history).length > 0;
		if (!hasData) {
			wrap.createDiv({
				cls: 'flashed-stats-empty',
				text: 'Noch keine Lerndaten. Die Statistik wird ab der ersten Bewertung aufgezeichnet.',
			});
		}

		// Heatmap
		const heat = wrap.createDiv({ cls: 'flashed-stats-section' });
		heat.createEl('h4', { text: 'Aktivität der letzten 12 Monate' });
		this.renderHeatmap(heat, heatmapCells(history, today));

		// Line chart
		const trend = wrap.createDiv({ cls: 'flashed-stats-section' });
		const head = trend.createDiv({ cls: 'flashed-stats-head' });
		head.createEl('h4', { text: 'Verlauf' });
		const seg = head.createDiv({ cls: 'flashed-segmented' });
		for (const r of RANGES) {
			const b = seg.createEl('button', { text: r.label });
			if (r.days === this.range) b.addClass('is-active');
			b.addEventListener('click', () => {
				this.range = r.days;
				this.render();
			});
		}
		const points = dailySeries(history, today, this.range);
		const sum = totals(points);
		const summary = trend.createDiv({ cls: 'flashed-stats-summary' });
		summary.setText(
			`${fmt(sum.reviews)} Antworten · ${fmt(sum.correct)} richtig · ${fmt(sum.wrong)} falsch · ${fmt(sum.new)} neue Karten`,
		);
		this.renderLegend(trend);
		this.renderLineChart(trend, points);
		this.renderTable(trend, points);
	}

	// ---------------------------------------------------------------- tiles

	private renderTiles(parent: HTMLElement, today: string): void {
		const history = this.plugin.data.history;
		const todayStats = history[today];
		const last30 = totals(dailySeries(history, today, 30));
		const rate = last30.reviews ? Math.round((last30.correct / last30.reviews) * 100) : null;

		let mature = 0;
		let learned = 0;
		const cards = this.plugin.activeCards();
		for (const c of cards) {
			const p = this.plugin.data.progress[c.id];
			if (!p || p.card.state === State.New) continue;
			learned++;
			if (p.card.scheduledDays >= 21) mature++;
		}

		const tiles = parent.createDiv({ cls: 'flashed-tiles' });
		tile(tiles, String(todayStats?.reviews ?? 0), 'heute gelernt', todayStats ? `${todayStats.wrong} falsch` : '');
		const streak = currentStreak(history, today);
		tile(tiles, String(streak), streak === 1 ? 'Tag in Folge' : 'Tage in Folge', `Rekord: ${longestStreak(history)}`);
		tile(tiles, rate === null ? '–' : `${rate} %`, 'richtig (30 Tage)', `${fmt(last30.reviews)} Antworten`);
		tile(tiles, fmt(learned), `von ${fmt(cards.length)} Karten gelernt`, `${fmt(mature)} gefestigt (≥ 21 T)`);
	}

	// ---------------------------------------------------------------- heatmap

	private renderHeatmap(parent: HTMLElement, cells: HeatCell[]): void {
		const box = parent.createDiv({ cls: 'flashed-heatmap' });
		const weeks = Math.max(...cells.map((c) => c.week)) + 1;
		const labelW = 26;
		const top = 16;
		const width = Math.max(320, box.clientWidth || this.contentEl.clientWidth - 48);
		const pitch = Math.max(6, Math.min(16, Math.floor((width - labelW) / weeks)));
		const size = pitch - 2;
		const svg = svgEl('svg', {
			width: labelW + weeks * pitch,
			height: top + 7 * pitch,
			role: 'img',
			'aria-label': 'Heatmap: gelernte Karten pro Tag',
		});
		box.appendChild(svg);

		for (const wd of [0, 2, 4]) {
			const t = svgEl('text', { x: 0, y: top + wd * pitch + size - 1, class: 'flashed-axis-label' });
			t.textContent = weekdayFmt.format(new Date(2024, 0, 1 + wd)).replace('.', '');
			svg.appendChild(t);
		}

		let lastMonth = -1;
		for (const c of cells) {
			if (c.weekday === 0) {
				const m = parseDayKey(c.day).getMonth();
				if (m !== lastMonth && c.week < weeks - 1) {
					if (lastMonth !== -1 || parseDayKey(c.day).getDate() <= 7) {
						const t = svgEl('text', { x: labelW + c.week * pitch, y: 10, class: 'flashed-axis-label' });
						t.textContent = monthFmt.format(parseDayKey(c.day)).replace('.', '');
						svg.appendChild(t);
					}
					lastMonth = m;
				}
			}
			if (c.future) continue;
			const rect = svgEl('rect', {
				x: labelW + c.week * pitch,
				y: top + c.weekday * pitch,
				width: size,
				height: size,
				rx: 2,
				class: `flashed-heat-cell level-${c.level}`,
				tabindex: 0,
			});
			const text = `${c.count === 1 ? '1 Karte' : `${fmt(c.count)} Karten`} · ${dateFmt.format(parseDayKey(c.day))}`;
			rect.setAttribute('aria-label', text);
			rect.addEventListener('pointerenter', (e) => this.showTooltip(e.clientX, e.clientY, [[text]]));
			rect.addEventListener('pointermove', (e) => this.moveTooltip(e.clientX, e.clientY));
			rect.addEventListener('pointerleave', () => this.hideTooltip());
			rect.addEventListener('focus', () => {
				const r = rect.getBoundingClientRect();
				this.showTooltip(r.right, r.top, [[text]]);
			});
			rect.addEventListener('blur', () => this.hideTooltip());
			svg.appendChild(rect);
		}

		const legend = parent.createDiv({ cls: 'flashed-heat-legend' });
		legend.createSpan({ text: 'weniger' });
		for (let l = 0; l <= 4; l++) legend.createSpan({ cls: `flashed-heat-swatch level-${l}` });
		legend.createSpan({ text: 'mehr' });
	}

	// ---------------------------------------------------------------- line chart

	private renderLegend(parent: HTMLElement): void {
		const legend = parent.createDiv({ cls: 'flashed-legend' });
		for (const s of SERIES) {
			const item = legend.createDiv({ cls: 'flashed-legend-item' });
			const key = item.createSvg('svg', { attr: { width: 18, height: 8 } });
			key.createSvg('line', {
				attr: { x1: 1, y1: 4, x2: 17, y2: 4, class: `flashed-line ${s.cls}`, 'stroke-dasharray': s.dash ? '4 3' : '' },
			});
			item.createSpan({ text: s.label });
		}
	}

	private renderLineChart(parent: HTMLElement, points: SeriesPoint[]): void {
		const box = parent.createDiv({ cls: 'flashed-linechart' });
		const width = Math.max(320, box.clientWidth || this.contentEl.clientWidth - 48);
		const height = 240;
		const m = { top: 12, right: 64, bottom: 24, left: 36 };
		const w = width - m.left - m.right;
		const h = height - m.top - m.bottom;
		const maxVal = Math.max(...points.map((p) => p.reviews));
		const { max, step } = niceScale(maxVal);
		const x = (i: number) => m.left + (points.length === 1 ? w / 2 : (i / (points.length - 1)) * w);
		const y = (v: number) => m.top + h - (v / max) * h;

		const svg = svgEl('svg', { width, height, role: 'img', 'aria-label': 'Liniendiagramm: gelernt, richtig, falsch pro Tag' });
		box.appendChild(svg);

		for (let v = 0; v <= max; v += step) {
			svg.appendChild(svgEl('line', { x1: m.left, x2: m.left + w, y1: y(v), y2: y(v), class: v === 0 ? 'flashed-baseline' : 'flashed-grid' }));
			const t = svgEl('text', { x: m.left - 8, y: y(v) + 4, class: 'flashed-axis-label', 'text-anchor': 'end' });
			t.textContent = fmt(v);
			svg.appendChild(t);
		}

		const tickCount = Math.min(6, points.length);
		for (let k = 0; k < tickCount; k++) {
			const i = Math.round((k / Math.max(1, tickCount - 1)) * (points.length - 1));
			const t = svgEl('text', {
				x: x(i),
				y: height - 6,
				class: 'flashed-axis-label',
				'text-anchor': k === 0 ? 'start' : k === tickCount - 1 ? 'end' : 'middle',
			});
			t.textContent = shortFmt.format(parseDayKey(points[i].day));
			svg.appendChild(t);
		}

		// Lines, then direct labels at the right end (nudged apart so they never overlap).
		const ends: { y: number; label: string; cls: string }[] = [];
		for (const s of SERIES) {
			const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p[s.key]).toFixed(1)}`).join('');
			svg.appendChild(svgEl('path', { d, class: `flashed-line ${s.cls}`, 'stroke-dasharray': s.dash ? '5 4' : '' }));
			ends.push({ y: y(points[points.length - 1][s.key]), label: s.label, cls: s.cls });
		}
		ends.sort((a, b) => a.y - b.y);
		for (let i = 1; i < ends.length; i++) ends[i].y = Math.max(ends[i].y, ends[i - 1].y + 13);
		// If that pushed the lowest label below the plot, shift the stack back up.
		const overflow = ends[ends.length - 1].y - (m.top + h);
		if (overflow > 0) for (const e of ends) e.y -= overflow;
		for (const e of ends) {
			const t = svgEl('text', { x: m.left + w + 8, y: e.y + 4, class: 'flashed-end-label' });
			t.textContent = e.label;
			svg.appendChild(t);
		}

		// Crosshair + tooltip.
		const cross = svgEl('line', { y1: m.top, y2: m.top + h, class: 'flashed-crosshair' });
		cross.style.display = 'none';
		svg.appendChild(cross);
		const dots = SERIES.map((s) => {
			const c = svgEl('circle', { r: 4, class: `flashed-dot ${s.cls}` });
			c.style.display = 'none';
			svg.appendChild(c);
			return c;
		});
		const hit = svgEl('rect', { x: m.left - 8, y: m.top, width: w + 16, height: h, fill: 'transparent', tabindex: 0 });
		svg.appendChild(hit);

		const show = (i: number, cx: number, cy: number) => {
			const p = points[i];
			cross.setAttribute('x1', String(x(i)));
			cross.setAttribute('x2', String(x(i)));
			cross.style.display = '';
			SERIES.forEach((s, k) => {
				dots[k].setAttribute('cx', String(x(i)));
				dots[k].setAttribute('cy', String(y(p[s.key])));
				dots[k].style.display = '';
			});
			this.showTooltip(cx, cy, [
				[dateFmt.format(parseDayKey(p.day))],
				...SERIES.map((s) => [fmt(p[s.key]), s.label, s.cls] as [string, string, string]),
			]);
		};
		const hide = () => {
			cross.style.display = 'none';
			for (const d of dots) d.style.display = 'none';
			this.hideTooltip();
		};
		const indexAt = (clientX: number) => {
			const r = svg.getBoundingClientRect();
			const rel = (clientX - r.left - m.left) / w;
			return Math.max(0, Math.min(points.length - 1, Math.round(rel * (points.length - 1))));
		};
		let focusIndex = points.length - 1;
		hit.addEventListener('pointermove', (e) => show(indexAt(e.clientX), e.clientX, e.clientY));
		hit.addEventListener('pointerleave', hide);
		hit.addEventListener('focus', () => {
			const r = svg.getBoundingClientRect();
			show(focusIndex, r.left + x(focusIndex), r.top + m.top);
		});
		hit.addEventListener('blur', hide);
		hit.addEventListener('keydown', (e) => {
			if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
			e.preventDefault();
			focusIndex = Math.max(0, Math.min(points.length - 1, focusIndex + (e.key === 'ArrowLeft' ? -1 : 1)));
			const r = svg.getBoundingClientRect();
			show(focusIndex, r.left + x(focusIndex), r.top + m.top);
		});
	}

	private renderTable(parent: HTMLElement, points: SeriesPoint[]): void {
		const details = parent.createEl('details', { cls: 'flashed-table' });
		details.createEl('summary', { text: 'Als Tabelle anzeigen' });
		const rows = points.filter((p) => p.reviews > 0).reverse();
		if (!rows.length) {
			details.createDiv({ cls: 'flashed-muted', text: 'Keine Lerntage in diesem Zeitraum.' });
			return;
		}
		const table = details.createEl('table');
		const head = table.createEl('thead').createEl('tr');
		for (const h of ['Tag', 'Gelernt', 'Richtig', 'Falsch', 'Neu']) head.createEl('th', { text: h });
		const body = table.createEl('tbody');
		for (const p of rows) {
			const tr = body.createEl('tr');
			tr.createEl('td', { text: dateFmt.format(parseDayKey(p.day)) });
			for (const v of [p.reviews, p.correct, p.wrong, p.new]) tr.createEl('td', { text: fmt(v) });
		}
	}

	// ---------------------------------------------------------------- tooltip

	/** rows: [title] or [value, label, seriesClass] */
	private showTooltip(cx: number, cy: number, rows: (string[] | [string, string, string])[]): void {
		const tip = this.tooltip;
		if (!tip) return;
		tip.empty();
		for (const row of rows) {
			const line = tip.createDiv({ cls: 'flashed-tooltip-row' });
			if (row.length === 1) {
				line.addClass('is-title');
				line.setText(row[0]);
				continue;
			}
			const key = line.createSvg('svg', { attr: { width: 12, height: 4 } });
			key.createSvg('line', { attr: { x1: 0, y1: 2, x2: 12, y2: 2, class: `flashed-line ${row[2]}` } });
			line.createSpan({ cls: 'flashed-tooltip-value', text: row[0] });
			line.createSpan({ cls: 'flashed-tooltip-label', text: row[1] });
		}
		tip.addClass('is-visible');
		this.moveTooltip(cx, cy);
	}

	private moveTooltip(cx: number, cy: number): void {
		const tip = this.tooltip;
		if (!tip) return;
		const host = this.contentEl.getBoundingClientRect();
		const tw = tip.offsetWidth;
		let left = cx - host.left + 14;
		if (left + tw > host.width - 8) left = cx - host.left - tw - 14;
		tip.style.left = `${Math.max(4, left)}px`;
		tip.style.top = `${cy - host.top + this.contentEl.scrollTop + 14}px`;
	}

	private hideTooltip(): void {
		this.tooltip?.removeClass('is-visible');
	}
}

function tile(parent: HTMLElement, value: string, label: string, sub: string): void {
	const t = parent.createDiv({ cls: 'flashed-tile' });
	t.createDiv({ cls: 'flashed-tile-value', text: value });
	t.createDiv({ cls: 'flashed-tile-label', text: label });
	if (sub) t.createDiv({ cls: 'flashed-tile-sub', text: sub });
}

function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
	const el = document.createElementNS(SVG_NS, tag);
	for (const [k, v] of Object.entries(attrs)) if (v !== '') el.setAttribute(k, String(v));
	return el;
}

function fmt(n: number): string {
	return n.toLocaleString('de-DE');
}
