import type { CardIndex, FileChange } from './card-index.ts';
import type { ScheduleInfo } from './decks.ts';
import { State, type SerializedCard } from './scheduler.ts';
import type { History } from './stats.ts';

export interface Settings {
	/** Target probability of remembering a card when it comes due. */
	desiredRetention: number;
	/** New cards introduced per day, across all decks. */
	newPerDay: number;
	/** Upper bound for intervals, in days. */
	maximumInterval: number;
}

export const DEFAULT_SETTINGS: Settings = {
	desiredRetention: 0.9,
	newPerDay: 20,
	maximumInterval: 36500,
};

/** Review state of a card. Lives only in data.json, never in the note. */
export interface StoredProgress {
	card: SerializedCard;
	/** Where the card was last seen (informational; the id is what matters). */
	path: string;
	/** Lets progress follow a card whose question was edited. */
	answerHash: string;
	/** Set while the card cannot be found in the vault; progress is dropped after a grace period. */
	missingSince?: string;
}

export interface PluginData {
	settings: Settings;
	progress: Record<string, StoredProgress>;
	today: { day: string; newCount: number };
	/** Answers per learning day, for the statistics view. */
	history: History;
	/** Folders and notes whose cards are left out of learning. */
	disabled: string[];
	/** Folders collapsed in the overview. */
	collapsed: string[];
}

export function loadPluginData(raw: unknown): PluginData {
	const data = (raw ?? {}) as Partial<PluginData>;
	return {
		settings: { ...DEFAULT_SETTINGS, ...(data.settings ?? {}) },
		progress: data.progress ?? {},
		today: data.today ?? { day: '', newCount: 0 },
		history: data.history ?? {},
		disabled: data.disabled ?? [],
		collapsed: data.collapsed ?? [],
	};
}

export function scheduleInfo(p: StoredProgress | undefined): ScheduleInfo | undefined {
	if (!p) return undefined;
	return {
		dueAt: new Date(p.card.dueAt),
		learning: p.card.state === State.Learning || p.card.state === State.Relearning,
	};
}

/**
 * When a card's question is edited its id changes. If, within the same file, a card
 * disappeared and a card with the same answer appeared, carry the progress over.
 */
export function carryOverEdits(change: FileChange, progress: Record<string, StoredProgress>): boolean {
	let changed = false;
	const candidates = change.removed.filter((c) => progress[c.id]);
	for (const added of change.added) {
		if (progress[added.id]) continue;
		const i = candidates.findIndex((c) => c.answerHash === added.answerHash && c.reversed === added.reversed);
		if (i < 0) continue;
		const [old] = candidates.splice(i, 1);
		progress[added.id] = { ...progress[old.id], path: added.path };
		delete progress[old.id];
		changed = true;
	}
	return changed;
}

const GRACE_DAYS = 30;

/**
 * Forget progress of cards that have been missing from the vault for a while.
 * The grace period protects against files that are not synced yet or briefly moved out.
 */
export function pruneOrphans(progress: Record<string, StoredProgress>, index: CardIndex, now: Date): boolean {
	let changed = false;
	const cutoff = now.getTime() - GRACE_DAYS * 86400000;
	for (const [id, p] of Object.entries(progress)) {
		if (index.has(id)) {
			if (p.missingSince) {
				delete p.missingSince;
				changed = true;
			}
		} else if (!p.missingSince) {
			p.missingSince = now.toISOString();
			changed = true;
		} else if (new Date(p.missingSince).getTime() < cutoff) {
			delete progress[id];
			changed = true;
		}
	}
	return changed;
}
