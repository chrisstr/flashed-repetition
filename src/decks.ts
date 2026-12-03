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

export interface DeckNode extends Counts {
	name: string;
	path: string;
	depth: number;
}

/** Flat, depth-first list of all folders that contain cards, with recursive counts. */
export function folderTree(cards: ParsedCard[], lookup: Lookup, now: Date): DeckNode[] {
	const byFolder = new Map<string, ParsedCard[]>();
	for (const card of cards) {
		const parts = card.path.split('/').slice(0, -1);
		for (let i = 1; i <= parts.length; i++) {
			const folder = parts.slice(0, i).join('/');
			let list = byFolder.get(folder);
			if (!list) byFolder.set(folder, (list = []));
			list.push(card);
		}
	}
	return [...byFolder.keys()]
		.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }))
		.map((path) => {
			const parts = path.split('/');
			return {
				name: parts[parts.length - 1],
				path,
				depth: parts.length - 1,
				...countCards(byFolder.get(path)!, lookup, now),
			};
		});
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
