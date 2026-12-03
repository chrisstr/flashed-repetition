import { Component, ItemView, MarkdownRenderer, Scope, ToggleComponent, setIcon, type WorkspaceLeaf } from 'obsidian';
import { deckLabel, type Deck, type DeckNode, type ReviewSession } from './decks.ts';
import type FlashedRepetitionPlugin from './main.ts';
import type { UndoToken } from './main.ts';
import type { ParsedCard } from './parser.ts';
import { GRADES, State, type Grade } from './scheduler.ts';
import { formatInterval } from './time.ts';

export const REVIEW_VIEW_TYPE = 'flashed-repetition-review';

const GRADE_LABELS: Record<Grade, string> = { 1: 'Nochmal', 2: 'Schwer', 3: 'Gut', 4: 'Leicht' };
const GRADE_CLASSES: Record<Grade, string> = { 1: 'is-again', 2: 'is-hard', 3: 'is-good', 4: 'is-easy' };

type Mode =
	| { kind: 'overview' }
	| {
			kind: 'review';
			deck: Deck;
			session: ReviewSession;
			cardId: string | null;
			revealed: boolean;
			undo: UndoToken[];
			startedWith: number;
	  };

export class ReviewView extends ItemView {
	private readonly plugin: FlashedRepetitionPlugin;
	private mode: Mode = { kind: 'overview' };
	private cardComponent: Component | null = null;
	private waitTimer: number | null = null;

	constructor(leaf: WorkspaceLeaf, plugin: FlashedRepetitionPlugin) {
		super(leaf);
		this.plugin = plugin;
		this.scope = new Scope(this.app.scope);
		this.registerKeys(this.scope);
	}

	getViewType(): string {
		return REVIEW_VIEW_TYPE;
	}

	getDisplayText(): string {
		return 'Flashed Repetition';
	}

	override getIcon(): string {
		return 'layers';
	}

	override async onOpen(): Promise<void> {
		this.contentEl.addClass('flashed-view');
		this.register(
			this.plugin.onChange(() => {
				if (this.mode.kind === 'overview') this.render();
			}),
		);
		this.render();
	}

	override async onClose(): Promise<void> {
		this.clearCard();
		this.clearWaitTimer();
	}

	// ---------------------------------------------------------------- navigation

	showOverview(): void {
		this.clearWaitTimer();
		this.mode = { kind: 'overview' };
		this.render();
	}

	start(deck: Deck): void {
		const session = this.plugin.buildSession(deck, new Date());
		this.mode = {
			kind: 'review',
			deck,
			session,
			cardId: null,
			revealed: false,
			undo: [],
			startedWith: session.remaining(),
		};
		this.advance();
	}

	private advance(): void {
		if (this.mode.kind !== 'review') return;
		this.clearWaitTimer();
		const { session } = this.mode;
		let id = session.current(new Date());
		// Skip cards that were deleted from their note during the session.
		while (id && !this.plugin.index.get(id)) {
			session.drop(id);
			id = session.current(new Date());
		}
		this.mode.cardId = id;
		this.mode.revealed = false;
		this.render();
		this.contentEl.focus();
	}

	// ---------------------------------------------------------------- actions

	private reveal(): void {
		if (this.mode.kind !== 'review' || !this.mode.cardId || this.mode.revealed) return;
		this.mode.revealed = true;
		this.render();
	}

	private rate(grade: Grade): void {
		if (this.mode.kind !== 'review' || !this.mode.cardId || !this.mode.revealed) return;
		const card = this.plugin.index.get(this.mode.cardId);
		if (!card) return this.advance();
		const now = new Date();
		const { token, next } = this.plugin.review(card, grade, now);
		this.mode.undo.push(token);
		this.mode.session.answer(
			card.id,
			{ dueAt: next.dueAt, learning: next.state === State.Learning || next.state === State.Relearning },
			now,
		);
		this.advance();
	}

	private undoLast(): void {
		if (this.mode.kind !== 'review') return;
		const token = this.mode.undo.pop();
		if (!token) return;
		this.plugin.undo(token);
		this.mode.session.undo(token.countedAsNew ? token.id : undefined);
		this.clearWaitTimer();
		this.mode.cardId = token.id;
		this.mode.revealed = true;
		this.render();
	}

	private registerKeys(scope: Scope): void {
		const handle = (fn: () => void) => () => {
			fn();
			return false;
		};
		scope.register([], ' ', handle(() => this.onSpace()));
		scope.register([], 'Enter', handle(() => this.onSpace()));
		for (const g of GRADES) scope.register([], String(g), handle(() => this.rate(g)));
		scope.register([], 'z', handle(() => this.undoLast()));
		scope.register(['Mod'], 'z', handle(() => this.undoLast()));
		scope.register([], 'e', handle(() => this.openCurrent()));
		scope.register([], 'Escape', handle(() => this.showOverview()));
	}

	private onSpace(): void {
		if (this.mode.kind !== 'review') return;
		if (!this.mode.cardId) return this.showOverview();
		if (this.mode.revealed) this.rate(3);
		else this.reveal();
	}

	private openCurrent(): void {
		if (this.mode.kind !== 'review' || !this.mode.cardId) return;
		const card = this.plugin.index.get(this.mode.cardId);
		if (card) void this.plugin.openCard(card);
	}

	// ---------------------------------------------------------------- rendering

	private render(): void {
		this.clearCard();
		const root = this.contentEl;
		const scroll = this.mode.kind === 'overview' ? root.scrollTop : 0;
		root.empty();
		root.tabIndex = -1;
		if (!this.plugin.isReady) {
			root.createDiv({ cls: 'flashed-empty', text: 'Karten werden gesucht …' });
			return;
		}
		if (this.mode.kind === 'overview') {
			this.renderOverview(root);
			root.scrollTop = scroll;
		}
		else if (this.mode.cardId) this.renderCard(root, this.mode.cardId);
		else this.renderDone(root);
	}

	private renderOverview(root: HTMLElement): void {
		const now = new Date();
		const { all, tree, newLeft } = this.plugin.overview(now);
		const wrap = root.createDiv({ cls: 'flashed-overview' });

		const hero = wrap.createDiv({ cls: 'flashed-hero' });
		const freshToday = Math.min(all.new, newLeft);
		const todo = all.due + freshToday;
		hero.createDiv({ cls: 'flashed-hero-number', text: String(todo) });
		hero.createDiv({
			cls: 'flashed-hero-label',
			text: todo === 1 ? 'Karte heute zu lernen' : 'Karten heute zu lernen',
		});
		const start = hero.createEl('button', { cls: 'mod-cta flashed-start', text: 'Alles lernen' });
		start.disabled = todo === 0;
		start.addEventListener('click', () => this.start({ kind: 'all' }));
		const totalCards = tree.filter((n) => n.depth === 0).reduce((sum, n) => sum + n.total, 0);
		const off = totalCards - all.total;
		hero.createDiv({
			cls: 'flashed-hero-sub',
			text:
				`${all.due} fällig · ${freshToday} von ${all.new} neuen (max. ${this.plugin.data.settings.newPerDay} pro Tag)` +
				` · ${totalCards} Karten` +
				(off > 0 ? `, davon ${off} ausgeschaltet` : ''),
		});

		const statsLink = hero.createEl('button', { cls: 'clickable-icon flashed-stats-link' });
		setIcon(statsLink.createSpan(), 'bar-chart-3');
		statsLink.createSpan({ text: 'Statistik' });
		statsLink.addEventListener('click', () => void this.plugin.openStats());

		if (totalCards === 0) {
			this.renderHowTo(wrap);
			return;
		}

		const head = wrap.createDiv({ cls: 'flashed-decks-head' });
		head.createEl('h4', { cls: 'flashed-section-title', text: 'Ordner und Notizen' });
		const legend = head.createDiv({ cls: 'flashed-decks-legend' });
		legend.createSpan({ cls: 'flashed-pill is-due', text: 'fällig' });
		legend.createSpan({ cls: 'flashed-pill is-new', text: 'neu' });
		legend.createSpan({ cls: 'flashed-deck-total', text: 'Karten' });
		legend.createSpan({ cls: 'flashed-legend-switch', text: 'aktiv' });

		const list = wrap.createDiv({ cls: 'flashed-decks' });
		const collapsed = new Set(this.plugin.data.collapsed);
		let hiddenBelow: string | null = null;
		for (const node of tree) {
			if (hiddenBelow !== null && node.path.startsWith(`${hiddenBelow}/`)) continue;
			hiddenBelow = null;
			const isCollapsed = node.kind === 'folder' && collapsed.has(node.path);
			this.renderDeckRow(list, node, isCollapsed);
			if (isCollapsed) hiddenBelow = node.path;
		}
	}

	private renderDeckRow(list: HTMLElement, node: DeckNode, isCollapsed: boolean): void {
		const disabled = node.off || node.inheritedOff;
		const row = list.createDiv({ cls: `flashed-deck is-${node.kind}` });
		if (disabled) row.addClass('is-off');
		row.style.setProperty('--depth', String(node.depth));

		const name = row.createDiv({ cls: 'flashed-deck-name' });
		const chevron = name.createSpan({ cls: 'flashed-deck-chevron' });
		if (node.kind === 'folder') {
			setIcon(chevron, isCollapsed ? 'chevron-right' : 'chevron-down');
			chevron.setAttribute('aria-label', isCollapsed ? 'Aufklappen' : 'Zuklappen');
			chevron.addEventListener('click', (e) => {
				e.stopPropagation();
				this.plugin.setCollapsed(node.path, !isCollapsed);
				this.render();
			});
		}
		setIcon(name.createSpan({ cls: 'flashed-deck-icon' }), node.kind === 'folder' ? 'folder' : 'file-text');
		name.createSpan({ cls: 'flashed-deck-label', text: node.name });

		const counts = row.createDiv({ cls: 'flashed-deck-counts' });
		const due = counts.createSpan({ cls: 'flashed-pill is-due', text: String(node.due) });
		due.setAttribute('aria-label', `${node.due} fällig`);
		if (node.due === 0) due.addClass('is-zero');
		const fresh = counts.createSpan({ cls: 'flashed-pill is-new', text: String(node.new) });
		fresh.setAttribute('aria-label', `${node.new} neu`);
		if (node.new === 0) fresh.addClass('is-zero');
		const total = counts.createSpan({ cls: 'flashed-deck-total', text: String(node.total) });
		total.setAttribute(
			'aria-label',
			node.active === node.total ? `${node.total} Karten` : `${node.total} Karten, ${node.active} aktiv`,
		);

		const switchWrap = row.createDiv({ cls: 'flashed-deck-switch' });
		switchWrap.addEventListener('click', (e) => e.stopPropagation());
		const toggle = new ToggleComponent(switchWrap)
			.setValue(!disabled)
			.setDisabled(node.inheritedOff)
			.onChange((value) => this.plugin.setEnabled(node.path, value));
		toggle.toggleEl.setAttribute(
			'aria-label',
			node.inheritedOff
				? 'Über einen übergeordneten Ordner ausgeschaltet'
				: disabled
					? 'Ausgeschaltet – Karten werden nicht gelernt'
					: 'Eingeschaltet – Karten werden gelernt',
		);

		if (!disabled) {
			row.addEventListener('click', () =>
				this.start(node.kind === 'folder' ? { kind: 'folder', path: node.path } : { kind: 'file', path: node.path }),
			);
		}
	}

	private renderHowTo(wrap: HTMLElement): void {
		const box = wrap.createDiv({ cls: 'flashed-howto' });
		box.createEl('h4', { text: 'Noch keine Karten gefunden' });
		box.createEl('p', { text: 'Schreib eine Karte als Callout in irgendeine Notiz:' });
		box.createEl('pre', { text: '> [!card]- Hauptstadt von Frankreich?\n> Paris' });
		box.createEl('p', {
			text:
				'Oder markiere Text und nutze den Befehl „Karteikarte einfügen / Auswahl umwandeln". ' +
				'Zeilen wie „Frage :: Antwort" werden dabei zu je einer Karte.',
		});
	}

	private renderCard(root: HTMLElement, id: string): void {
		if (this.mode.kind !== 'review') return;
		const card = this.plugin.index.get(id);
		if (!card) return;
		const { session, revealed, deck, startedWith } = this.mode;
		const now = new Date();

		const top = root.createDiv({ cls: 'flashed-topbar' });
		const back = top.createEl('button', { cls: 'clickable-icon flashed-back', attr: { 'aria-label': 'Zur Übersicht (Esc)' } });
		setIcon(back, 'arrow-left');
		back.addEventListener('click', () => this.showOverview());
		top.createDiv({ cls: 'flashed-deck-title', text: deckLabel(deck) });
		const c = session.counts();
		const counts = top.createDiv({ cls: 'flashed-counts' });
		counts.createSpan({ cls: 'flashed-pill is-new', text: String(c.new), attr: { 'aria-label': 'neu' } });
		counts.createSpan({ cls: 'flashed-pill is-learning', text: String(c.learning), attr: { 'aria-label': 'in Lernphase' } });
		counts.createSpan({ cls: 'flashed-pill is-due', text: String(c.review), attr: { 'aria-label': 'fällig' } });

		const progress = root.createDiv({ cls: 'flashed-progress' });
		const done = session.reviewed;
		const ratio = done / Math.max(1, done + session.remaining());
		progress.createDiv({ cls: 'flashed-progress-bar' }).style.width = `${Math.round(ratio * 100)}%`;
		progress.setAttribute('aria-label', `${done} von ${Math.max(startedWith, done + session.remaining())}`);

		const stage = root.createDiv({ cls: 'flashed-stage' });
		const sheet = stage.createDiv({ cls: 'flashed-card' });
		const meta = sheet.createDiv({ cls: 'flashed-card-meta' });
		const stored = this.plugin.data.progress[card.id];
		const state = meta.createSpan({ cls: 'flashed-card-state', text: stateLabel(stored?.card.state) });
		if (card.reversed) {
			const badge = state.createSpan({ cls: 'flashed-reverse-badge', attr: { 'aria-label': 'Rückwärts abgefragt' } });
			setIcon(badge, 'arrow-left-right');
			badge.createSpan({ text: 'rückwärts' });
		}
		const source = meta.createEl('a', { cls: 'flashed-card-source', text: card.path.replace(/\.md$/, '') });
		source.setAttribute('aria-label', 'Notiz öffnen (E)');
		source.addEventListener('click', (e) => {
			e.preventDefault();
			void this.plugin.openCard(card);
		});

		this.cardComponent = new Component();
		this.cardComponent.load();
		const q = sheet.createDiv({ cls: 'flashed-question markdown-rendered' });
		void MarkdownRenderer.render(this.app, card.question, q, card.path, this.cardComponent);

		if (revealed) {
			sheet.createEl('hr', { cls: 'flashed-divider' });
			const a = sheet.createDiv({ cls: 'flashed-answer markdown-rendered' });
			void MarkdownRenderer.render(this.app, card.answer, a, card.path, this.cardComponent);
		}

		const footer = root.createDiv({ cls: 'flashed-footer' });
		if (!revealed) {
			const show = footer.createEl('button', { cls: 'mod-cta flashed-reveal' });
			show.createSpan({ text: 'Antwort zeigen' });
			show.createSpan({ cls: 'flashed-kbd', text: 'Leertaste' });
			show.addEventListener('click', () => this.reveal());
		} else {
			const preview = this.plugin.scheduler.preview(this.plugin.fsrsCard(card.id, now), now);
			const grades = footer.createDiv({ cls: 'flashed-grades' });
			for (const g of GRADES) {
				const btn = grades.createEl('button', { cls: `flashed-grade ${GRADE_CLASSES[g]}` });
				btn.createSpan({ cls: 'flashed-grade-interval', text: formatInterval(now, preview[g]) });
				btn.createSpan({ cls: 'flashed-grade-label', text: GRADE_LABELS[g] });
				btn.createSpan({ cls: 'flashed-kbd', text: String(g) });
				btn.addEventListener('click', () => this.rate(g));
			}
		}

		const tools = root.createDiv({ cls: 'flashed-tools' });
		if (this.mode.undo.length) {
			const undo = tools.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': 'Rückgängig (Z)' } });
			setIcon(undo, 'undo-2');
			undo.addEventListener('click', () => this.undoLast());
		}
		const edit = tools.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': 'In Notiz bearbeiten (E)' } });
		setIcon(edit, 'pencil');
		edit.addEventListener('click', () => void this.plugin.openCard(card));
	}

	private renderDone(root: HTMLElement): void {
		if (this.mode.kind !== 'review') return;
		const { session, deck } = this.mode;
		const wrap = root.createDiv({ cls: 'flashed-done' });
		setIcon(wrap.createDiv({ cls: 'flashed-done-icon' }), 'party-popper');
		wrap.createEl('h3', { text: session.reviewed ? 'Geschafft!' : 'Nichts zu lernen' });
		wrap.createEl('p', {
			text: session.reviewed
				? `${session.reviewed} ${session.reviewed === 1 ? 'Karte' : 'Karten'} in „${deckLabel(deck)}" gelernt.`
				: `In „${deckLabel(deck)}" ist gerade nichts fällig.`,
		});
		const next = session.nextWaiting();
		if (next) {
			wrap.createEl('p', {
				cls: 'flashed-muted',
				text: `Die nächste Lernkarte ist in ${formatInterval(new Date(), next)} wieder dran – diese Ansicht holt sie automatisch.`,
			});
			this.waitTimer = window.setTimeout(() => this.advance(), Math.max(1000, next.getTime() - Date.now() + 500));
		}
		const actions = wrap.createDiv({ cls: 'flashed-done-actions' });
		if (this.mode.undo.length) {
			const undo = actions.createEl('button', { text: 'Letzte Bewertung rückgängig' });
			undo.addEventListener('click', () => this.undoLast());
		}
		const stats = actions.createEl('button', { text: 'Statistik' });
		stats.addEventListener('click', () => void this.plugin.openStats());
		const back = actions.createEl('button', { cls: 'mod-cta', text: 'Zur Übersicht' });
		back.addEventListener('click', () => this.showOverview());
	}

	private clearCard(): void {
		this.cardComponent?.unload();
		this.cardComponent = null;
	}

	private clearWaitTimer(): void {
		if (this.waitTimer !== null) window.clearTimeout(this.waitTimer);
		this.waitTimer = null;
	}
}

function stateLabel(state: number | undefined): string {
	switch (state) {
		case undefined:
		case State.New:
			return 'Neu';
		case State.Learning:
			return 'Lernen';
		case State.Relearning:
			return 'Wiederholen';
		default:
			return 'Wiederholung';
	}
}
