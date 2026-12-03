import { Editor, MarkdownView, Notice, Plugin, TFile, TFolder, type TAbstractFile, debounce } from 'obsidian';
import { CardIndex } from './card-index.ts';
import { composeCards, toggleReverse } from './compose.ts';
import { buildSession, countCards, deckTree, isDisabled, type Deck, type ReviewSession } from './decks.ts';
import { mayContainCards, parseCards, type ParsedCard } from './parser.ts';
import { CardScheduler, deserializeCard, serializeCard, type FsrsCard, type Grade } from './scheduler.ts';
import { FlashedSettingTab } from './settings.ts';
import {
	carryOverEdits,
	loadPluginData,
	pruneOrphans,
	scheduleInfo,
	type PluginData,
	type StoredProgress,
} from './store.ts';
import { recordAnswer } from './stats.ts';
import { dayKey } from './time.ts';
import { STATS_VIEW_TYPE, StatsView } from './stats-view.ts';
import { REVIEW_VIEW_TYPE, ReviewView } from './view.ts';

export interface UndoToken {
	id: string;
	previous: StoredProgress | undefined;
	countedAsNew: boolean;
	day: string;
	grade: Grade;
}

export default class FlashedRepetitionPlugin extends Plugin {
	data!: PluginData;
	scheduler!: CardScheduler;
	readonly index = new CardIndex();
	private ready = false;
	private statusEl: HTMLElement | null = null;
	private readonly pending = new Map<string, number>();

	override async onload(): Promise<void> {
		this.data = loadPluginData(await this.loadData());
		await this.rebuildScheduler();

		this.registerView(REVIEW_VIEW_TYPE, (leaf) => new ReviewView(leaf, this));
		this.registerView(STATS_VIEW_TYPE, (leaf) => new StatsView(leaf, this));
		this.addRibbonIcon('layers', 'Flashed Repetition: Lernen', () => void this.openReview());
		this.statusEl = this.addStatusBarItem();
		this.statusEl.addClass('flashed-status', 'mod-clickable');
		this.registerDomEvent(this.statusEl, 'click', () => void this.openReview());

		this.addCommands();
		this.addSettingTab(new FlashedSettingTab(this.app, this));

		this.registerEvent(
			this.app.workspace.on('editor-menu', (menu, editor) => {
				menu.addItem((item) =>
					item
						.setTitle(editor.somethingSelected() ? 'In Karteikarte umwandeln' : 'Karteikarte einfügen')
						.setIcon('layers')
						.onClick(() => this.insertCard(editor)),
				);
				const toggle = this.reverseToggleAt(editor);
				if (toggle) {
					menu.addItem((item) =>
						item
							.setTitle(toggle.reverse ? 'Karte auch rückwärts abfragen' : 'Karte nur vorwärts abfragen')
							.setIcon('arrow-left-right')
							.onClick(() => this.applyReverseToggle(editor)),
					);
				}
			}),
		);

		this.app.workspace.onLayoutReady(() => void this.initialScan());
		// Refresh counts when the learning day rolls over.
		this.registerInterval(window.setInterval(() => this.notifyChanged(), 5 * 60 * 1000));
	}

	override onunload(): void {
		for (const timer of this.pending.values()) window.clearTimeout(timer);
		this.requestSave.run();
	}

	// ---------------------------------------------------------------- commands

	private addCommands(): void {
		this.addCommand({
			id: 'open-review',
			name: 'Lernübersicht öffnen',
			callback: () => void this.openReview(),
		});
		this.addCommand({
			id: 'open-stats',
			name: 'Lernstatistik öffnen',
			callback: () => void this.openStats(),
		});
		this.addCommand({
			id: 'review-all',
			name: 'Alle fälligen Karten lernen',
			callback: () => void this.openReview({ kind: 'all' }),
		});
		this.addCommand({
			id: 'review-note',
			name: 'Karten dieser Notiz lernen',
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!file || file.extension !== 'md') return false;
				if (!checking) void this.openReview({ kind: 'file', path: file.path });
				return true;
			},
		});
		this.addCommand({
			id: 'review-folder',
			name: 'Karten dieses Ordners lernen',
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!file?.parent) return false;
				if (!checking) void this.openReview({ kind: 'folder', path: file.parent.isRoot() ? '' : file.parent.path });
				return true;
			},
		});
		this.addCommand({
			id: 'toggle-reverse',
			name: 'Karte rückwärts abfragen ein/aus',
			icon: 'arrow-left-right',
			editorCheckCallback: (checking, editor) => {
				if (!this.reverseToggleAt(editor)) return false;
				if (!checking) this.applyReverseToggle(editor);
				return true;
			},
		});
		this.addCommand({
			id: 'insert-card',
			name: 'Karteikarte einfügen / Auswahl umwandeln',
			icon: 'layers',
			editorCallback: (editor) => this.insertCard(editor),
		});
	}

	insertCard(editor: Editor): void {
		const selection = editor.getSelection();
		const composed = composeCards(selection);
		let prefix = '';
		let from = editor.getCursor('from');
		const to = editor.getCursor('to');

		if (!selection) {
			const line = editor.getLine(from.line);
			if (line.trim()) {
				// Start below the current line instead of splitting it.
				from = { line: from.line, ch: line.length };
				prefix = '\n\n';
			} else if (from.line > 0 && editor.getLine(from.line - 1).startsWith('>')) {
				// Directly below another callout it would merge into it.
				prefix = '\n';
			}
		} else if (from.ch > 0) {
			prefix = '\n\n';
		} else if (from.line > 0 && editor.getLine(from.line - 1).startsWith('>')) {
			prefix = '\n';
		}

		editor.replaceRange(prefix + composed.text, from, selection ? to : from);
		const startLine = from.line + prefix.split('\n').length - 1;
		const startCh = prefix ? 0 : from.ch;
		editor.setCursor({
			line: startLine + composed.cursor.line,
			ch: (composed.cursor.line === 0 ? startCh : 0) + composed.cursor.ch,
		});
		editor.focus();
	}

	private reverseToggleAt(editor: Editor) {
		return toggleReverse((i) => editor.getLine(i), editor.getCursor().line);
	}

	private applyReverseToggle(editor: Editor): void {
		const toggle = this.reverseToggleAt(editor);
		if (!toggle) return;
		const old = editor.getLine(toggle.line);
		editor.replaceRange(toggle.text, { line: toggle.line, ch: 0 }, { line: toggle.line, ch: old.length });
		new Notice(toggle.reverse ? 'Karte wird jetzt auch rückwärts abgefragt.' : 'Karte wird nur noch vorwärts abgefragt.');
	}

	async openStats(): Promise<void> {
		const { workspace } = this.app;
		let leaf = workspace.getLeavesOfType(STATS_VIEW_TYPE)[0];
		if (!leaf) {
			leaf = workspace.getLeaf('tab');
			await leaf.setViewState({ type: STATS_VIEW_TYPE, active: true });
		}
		await workspace.revealLeaf(leaf);
	}

	async openReview(deck?: Deck): Promise<void> {
		const { workspace } = this.app;
		let leaf = workspace.getLeavesOfType(REVIEW_VIEW_TYPE)[0];
		if (!leaf) {
			leaf = workspace.getLeaf('tab');
			await leaf.setViewState({ type: REVIEW_VIEW_TYPE, active: true });
		}
		await workspace.revealLeaf(leaf);
		const view = leaf.view;
		if (view instanceof ReviewView) {
			if (deck) view.start(deck);
			else view.showOverview();
		}
	}

	// ---------------------------------------------------------------- indexing

	private async initialScan(): Promise<void> {
		const files = this.app.vault.getMarkdownFiles();
		await Promise.all(files.map((f) => this.indexFile(f, false)));
		this.ready = true;
		const pruned = pruneOrphans(this.data.progress, this.index, new Date());
		if (pruned) this.requestSave();

		this.registerEvent(this.app.vault.on('modify', (f) => this.scheduleIndex(f)));
		this.registerEvent(this.app.vault.on('create', (f) => this.scheduleIndex(f)));
		this.registerEvent(this.app.vault.on('delete', (f) => this.onDelete(f)));
		this.registerEvent(this.app.vault.on('rename', (f, oldPath) => this.onRename(f, oldPath)));
		this.notifyChanged();
	}

	private scheduleIndex(file: TAbstractFile): void {
		if (!(file instanceof TFile) || file.extension !== 'md') return;
		const existing = this.pending.get(file.path);
		if (existing) window.clearTimeout(existing);
		this.pending.set(
			file.path,
			window.setTimeout(() => {
				this.pending.delete(file.path);
				void this.indexFile(file, true);
			}, 400),
		);
	}

	private async indexFile(file: TFile, notify: boolean): Promise<void> {
		const text = await this.app.vault.cachedRead(file);
		const cards = mayContainCards(text) ? parseCards(text, file.path) : [];
		const change = this.index.setFile(file.path, cards);
		if (carryOverEdits(change, this.data.progress)) this.requestSave();
		if (notify && (change.added.length || change.removed.length || cards.length)) this.notifyChanged();
	}

	private onDelete(file: TAbstractFile): void {
		if (file instanceof TFile) {
			if (this.index.removeFile(file.path).length) this.notifyChanged();
		} else if (file instanceof TFolder) {
			for (const path of this.index.paths()) if (path.startsWith(`${file.path}/`)) this.index.removeFile(path);
			this.notifyChanged();
		}
	}

	private onRename(file: TAbstractFile, oldPath: string): void {
		this.renamePathSettings(oldPath, file.path);
		if (file instanceof TFile) {
			this.index.renameFile(oldPath, file.path);
		} else if (file instanceof TFolder) {
			for (const path of this.index.paths()) {
				if (path.startsWith(`${oldPath}/`)) this.index.renameFile(path, file.path + path.slice(oldPath.length));
			}
		}
		this.notifyChanged();
	}

	// ---------------------------------------------------------------- scheduling

	async rebuildScheduler(): Promise<void> {
		const { desiredRetention, maximumInterval } = this.data.settings;
		this.scheduler = await CardScheduler.create({ desiredRetention, maximumInterval });
	}

	get isReady(): boolean {
		return this.ready;
	}

	private lookup = (id: string) => scheduleInfo(this.data.progress[id]);

	fsrsCard(id: string, now: Date): FsrsCard {
		const stored = this.data.progress[id];
		return stored ? deserializeCard(stored.card) : this.scheduler.newCard(now);
	}

	newCardsLeftToday(now: Date): number {
		const key = dayKey(now);
		const used = this.data.today.day === key ? this.data.today.newCount : 0;
		return Math.max(0, this.data.settings.newPerDay - used);
	}

	buildSession(deck: Deck, now: Date): ReviewSession {
		return buildSession(this.activeCards(), this.lookup, deck, now, this.newCardsLeftToday(now));
	}

	// ---------------------------------------------------------------- switches

	disabledSet(): Set<string> {
		return new Set(this.data.disabled);
	}

	/** Cards that take part in learning: not in a switched-off folder or note. */
	activeCards(): ParsedCard[] {
		const off = this.disabledSet();
		const all = this.index.all();
		return off.size ? all.filter((c) => !isDisabled(c.path, off)) : all;
	}

	isPathDisabled(path: string): boolean {
		return isDisabled(path, this.disabledSet());
	}

	setEnabled(path: string, enabled: boolean): void {
		const off = this.disabledSet();
		if (enabled) off.delete(path);
		else off.add(path);
		this.data.disabled = [...off].sort();
		this.requestSave();
		this.notifyChanged();
	}

	setCollapsed(path: string, collapsed: boolean): void {
		const set = new Set(this.data.collapsed);
		if (collapsed) set.add(path);
		else set.delete(path);
		this.data.collapsed = [...set].sort();
		this.requestSave();
	}

	/** Keep switches attached to folders and notes that are renamed or moved. */
	private renamePathSettings(oldPath: string, newPath: string): void {
		const move = (list: string[]) =>
			list.map((p) => (p === oldPath ? newPath : p.startsWith(`${oldPath}/`) ? newPath + p.slice(oldPath.length) : p));
		const disabled = move(this.data.disabled);
		const collapsed = move(this.data.collapsed);
		if (disabled.join('\n') !== this.data.disabled.join('\n') || collapsed.join('\n') !== this.data.collapsed.join('\n')) {
			this.data.disabled = disabled;
			this.data.collapsed = collapsed;
			this.requestSave();
		}
	}

	overview(now: Date) {
		return {
			all: countCards(this.activeCards(), this.lookup, now),
			tree: deckTree(this.index.all(), this.lookup, now, this.disabledSet()),
			newLeft: this.newCardsLeftToday(now),
		};
	}

	review(card: ParsedCard, grade: Grade, now: Date): { token: UndoToken; next: FsrsCard } {
		const previous = this.data.progress[card.id];
		const next = this.scheduler.review(this.fsrsCard(card.id, now), grade, now);
		this.data.progress[card.id] = { card: serializeCard(next), path: card.path, answerHash: card.answerHash };

		const day = dayKey(now);
		const countedAsNew = !previous;
		if (countedAsNew) {
			if (this.data.today.day !== day) this.data.today = { day, newCount: 0 };
			this.data.today.newCount++;
		}
		recordAnswer(this.data.history, day, grade, countedAsNew);
		this.requestSave();
		this.notifyChanged();
		return {
			token: { id: card.id, previous: previous && structuredClone(previous), countedAsNew, day, grade },
			next,
		};
	}

	undo(token: UndoToken): void {
		if (token.previous) this.data.progress[token.id] = token.previous;
		else delete this.data.progress[token.id];
		if (token.countedAsNew && this.data.today.day === token.day && this.data.today.newCount > 0) {
			this.data.today.newCount--;
		}
		recordAnswer(this.data.history, token.day, token.grade, token.countedAsNew, -1);
		this.requestSave();
		this.notifyChanged();
	}

	async openCard(card: ParsedCard): Promise<void> {
		const file = this.app.vault.getAbstractFileByPath(card.path);
		if (!(file instanceof TFile)) return;
		const leaf = this.app.workspace.getLeaf('tab');
		await leaf.openFile(file, { active: true, eState: { line: card.line } });
		const view = leaf.view;
		if (view instanceof MarkdownView) {
			view.editor.setCursor({ line: card.line, ch: 0 });
			view.editor.scrollIntoView({ from: { line: card.line, ch: 0 }, to: { line: card.line, ch: 0 } }, true);
		}
	}

	// ---------------------------------------------------------------- persistence & events

	requestSave = debounce(() => void this.saveData(this.data), 1000, true);

	async saveNow(): Promise<void> {
		await this.saveData(this.data);
	}

	private readonly listeners = new Set<() => void>();

	onChange(fn: () => void): () => void {
		this.listeners.add(fn);
		return () => this.listeners.delete(fn);
	}

	private notifyChanged = debounce(
		() => {
			this.updateStatusBar();
			for (const fn of this.listeners) fn();
		},
		200,
		true,
	);

	private updateStatusBar(): void {
		if (!this.statusEl || !this.ready) return;
		const counts = countCards(this.activeCards(), this.lookup, new Date());
		const fresh = Math.min(counts.new, this.newCardsLeftToday(new Date()));
		const total = counts.due + fresh;
		this.statusEl.setText(total ? `🗂 ${total} zu lernen` : '🗂 fertig');
		this.statusEl.setAttribute('aria-label', `${counts.due} fällig, ${fresh} neu – klicken zum Lernen`);
	}
}
