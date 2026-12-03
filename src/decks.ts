import type { ParsedCard } from './parser.ts';
import { nextDayStart } from './time.ts';

/** Decks are not configured: every folder and every note is one. */
export type Deck = { kind: 'all' } | { kind: 'folder'; path: string } | { kind: 'file'; path: string };

/** What the deck logic needs to know about a card's schedule. Undefined = never reviewed. */
export interface ScheduleInfo {
	dueAt: Date;
	/** In (re)learning steps: short intervals within the same day. */
	learning: boolean;
}
export type Lookup = (id: string) => ScheduleInfo | undefined;

export function inDeck(path: string, deck: Deck): boolean {
	switch (deck.kind) {
		case 'all':
			return true;
		case 'file':
			return path === deck.path;
		case 'folder':
			return deck.path === '' || path.startsWith(`${deck.path}/`);
	}
}

export function deckLabel(deck: Deck): string {
	if (deck.kind === 'all') return 'Alle Karten';
	const name = deck.path.split('/').pop() ?? deck.path;
	return deck.kind === 'file' ? name.replace(/\.md$/, '') : name;
}

export interface Counts {
	new: number;
	due: number;
	total: number;
}

export function countCards(cards: ParsedCard[], lookup: Lookup, now: Date): Counts {
	const horizon = nextDayStart(now).getTime();
	const counts: Counts = { new: 0, due: 0, total: cards.length };
	for (const card of cards) {
		const info = lookup(card.id);
		if (!info) counts.new++;
		else if (info.dueAt.getTime() < horizon) counts.due++;
	}
	return counts;
}

/** True if the path itself or one of its parent folders is switched off. */
export function isDisabled(path: string, disabled: ReadonlySet<string>): boolean {
	if (disabled.size === 0) return false;
	if (disabled.has(path)) return true;
	for (let i = path.indexOf('/'); i >= 0; i = path.indexOf('/', i + 1)) {
		if (disabled.has(path.slice(0, i))) return true;
	}
	return false;
}

export interface DeckNode {
	kind: 'folder' | 'file';
	/** Folder path, or note path including `.md`. */
	path: string;
	name: string;
	depth: number;
	/** All cards below this node, switched on or not. */
	total: number;
	/** Cards that take part in learning (not switched off). */
	active: number;
	new: number;
	due: number;
	/** Switched off itself. */
	off: boolean;
	/** Switched off through a parent folder. */
	inheritedOff: boolean;
	hasChildren: boolean;
}

/**
 * Depth-first list of every folder and note that contains cards, with recursive counts.
 * `new` and `due` only count cards that are switched on; `total` counts all.
 */
export function deckTree(
	cards: ParsedCard[],
	lookup: Lookup,
	now: Date,
	disabled: ReadonlySet<string> = new Set(),
): DeckNode[] {
	const horizon = nextDayStart(now).getTime();
	const nodes = new Map<string, DeckNode>();
	const node = (kind: DeckNode['kind'], path: string): DeckNode => {
		let n = nodes.get(path);
		if (!n) {
			const parts = path.split('/');
			const name = parts[parts.length - 1];
			n = {
				kind,
				path,
				name: kind === 'file' ? name.replace(/\.md$/, '') : name,
				depth: parts.length - 1,
				total: 0,
				active: 0,
				new: 0,
				due: 0,
				off: disabled.has(path),
				inheritedOff: false,
				hasChildren: kind === 'folder',
			};
			nodes.set(path, n);
		}
		return n;
	};

	for (const card of cards) {
		const parts = card.path.split('/');
		const chain: DeckNode[] = [];
		for (let i = 1; i < parts.length; i++) chain.push(node('folder', parts.slice(0, i).join('/')));
		chain.push(node('file', card.path));
		const on = !isDisabled(card.path, disabled);
		const info = on ? lookup(card.id) : undefined;
		for (const n of chain) {
			n.total++;
			if (!on) continue;
			n.active++;
			if (!info) n.new++;
			else if (info.dueAt.getTime() < horizon) n.due++;
		}
	}

	for (const n of nodes.values()) {
		const parts = n.path.split('/');
		for (let i = 1; i < parts.length && !n.inheritedOff; i++) {
			if (disabled.has(parts.slice(0, i).join('/'))) n.inheritedOff = true;
		}
	}

	// Folders before notes on each level, both alphabetical.
	const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
	const children = new Map<string, DeckNode[]>();
	for (const n of nodes.values()) {
		const parent = n.path.includes('/') ? n.path.slice(0, n.path.lastIndexOf('/')) : '';
		let list = children.get(parent);
		if (!list) children.set(parent, (list = []));
		list.push(n);
	}
	const out: DeckNode[] = [];
	const visit = (parent: string) => {
		const list = (children.get(parent) ?? []).sort((a, b) =>
			a.kind !== b.kind ? (a.kind === 'folder' ? -1 : 1) : collator.compare(a.name, b.name),
		);
		for (const n of list) {
			out.push(n);
			if (n.kind === 'folder') visit(n.path);
		}
	};
	visit('');
	return out;
}

const LEARN_AHEAD_MS = 20 * 60 * 1000;

interface Waiting {
	id: string;
	due: number;
}

interface Snapshot {
	queue: string[];
	waiting: Waiting[];
	reviewed: number;
}

/** The order in which cards are shown during one learning session. */
export class ReviewSession {
	private queue: string[];
	private waiting: Waiting[];
	private readonly newIds: Set<string>;
	private readonly history: Snapshot[] = [];
	reviewed = 0;

	constructor(queue: string[], newIds: Iterable<string>, waiting: Waiting[] = []) {
		this.queue = [...queue];
		this.newIds = new Set(newIds);
		this.waiting = [...waiting].sort((a, b) => a.due - b.due);
	}

	/** The card to show now, or null when the session is finished (for now). */
	current(now: Date): string | null {
		const t = now.getTime();
		const firstWaiting = this.waiting[0];
		if (firstWaiting && firstWaiting.due <= t) return firstWaiting.id;
		if (this.queue.length) return this.queue[0];
		if (firstWaiting && firstWaiting.due <= t + LEARN_AHEAD_MS) return firstWaiting.id;
		return null;
	}

	answer(id: string, next: ScheduleInfo, now: Date): void {
		this.history.push({ queue: [...this.queue], waiting: [...this.waiting], reviewed: this.reviewed });
		this.queue = this.queue.filter((q) => q !== id);
		this.waiting = this.waiting.filter((w) => w.id !== id);
		this.newIds.delete(id);
		this.reviewed++;
		if (next.learning && next.dueAt.getTime() < nextDayStart(now).getTime()) {
			this.waiting.push({ id, due: next.dueAt.getTime() });
			this.waiting.sort((a, b) => a.due - b.due);
		}
	}

	/** Remove a card without counting it, e.g. because it was deleted from its note. */
	drop(id: string): void {
		this.queue = this.queue.filter((q) => q !== id);
		this.waiting = this.waiting.filter((w) => w.id !== id);
		this.newIds.delete(id);
	}

	canUndo(): boolean {
		return this.history.length > 0;
	}

	/** Restores the order before the last answer. Caller restores the card's schedule. */
	undo(newId?: string): void {
		const snap = this.history.pop();
		if (!snap) return;
		this.queue = snap.queue;
		this.waiting = snap.waiting;
		this.reviewed = snap.reviewed;
		if (newId) this.newIds.add(newId);
	}

	counts(): { new: number; review: number; learning: number } {
		let fresh = 0;
		for (const id of this.queue) if (this.newIds.has(id)) fresh++;
		return { new: fresh, review: this.queue.length - fresh, learning: this.waiting.length };
	}

	/** When the next learning card becomes due, if any are left today. */
	nextWaiting(): Date | null {
		return this.waiting.length ? new Date(this.waiting[0].due) : null;
	}

	remaining(): number {
		return this.queue.length + this.waiting.length;
	}
}

export function buildSession(
	cards: ParsedCard[],
	lookup: Lookup,
	deck: Deck,
	now: Date,
	newLimit: number,
): ReviewSession {
	const horizon = nextDayStart(now).getTime();
	const t = now.getTime();
	const due: { id: string; due: number }[] = [];
	const waiting: Waiting[] = [];
	const fresh: string[] = [];

	for (const card of cards) {
		if (!inDeck(card.path, deck)) continue;
		const info = lookup(card.id);
		if (!info) {
			fresh.push(card.id);
			continue;
		}
		const d = info.dueAt.getTime();
		if (d >= horizon) continue;
		if (info.learning && d > t) waiting.push({ id: card.id, due: d });
		else due.push({ id: card.id, due: d });
	}

	due.sort((a, b) => a.due - b.due);
	const newIds = fresh.slice(0, Math.max(0, newLimit));
	return new ReviewSession([...due.map((d) => d.id), ...newIds], newIds, waiting);
}
