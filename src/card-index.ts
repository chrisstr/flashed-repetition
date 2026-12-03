import { hash } from './hash.ts';
import type { ParsedCard } from './parser.ts';

export interface FileChange {
	added: ParsedCard[];
	removed: ParsedCard[];
}

/** All cards in the vault, by file and by id. Ids are unique across the vault. */
export class CardIndex {
	private readonly byPath = new Map<string, ParsedCard[]>();
	private readonly byId = new Map<string, ParsedCard>();

	setFile(path: string, parsed: ParsedCard[]): FileChange {
		const previous = this.byPath.get(path) ?? [];
		for (const card of previous) this.byId.delete(card.id);

		const cards = parsed.map((card) => {
			// Same question in two different notes: keep the first, disambiguate the other by path.
			const id = this.byId.has(card.id) ? `${card.id}-${hash(path)}` : card.id;
			const placed = { ...card, id, path };
			this.byId.set(id, placed);
			return placed;
		});
		if (cards.length) this.byPath.set(path, cards);
		else this.byPath.delete(path);

		const before = new Set(previous.map((c) => c.id));
		const after = new Set(cards.map((c) => c.id));
		return {
			added: cards.filter((c) => !before.has(c.id)),
			removed: previous.filter((c) => !after.has(c.id)),
		};
	}

	removeFile(path: string): ParsedCard[] {
		const previous = this.byPath.get(path) ?? [];
		for (const card of previous) this.byId.delete(card.id);
		this.byPath.delete(path);
		return previous;
	}

	renameFile(oldPath: string, newPath: string): void {
		const cards = this.byPath.get(oldPath);
		if (!cards) return;
		this.byPath.delete(oldPath);
		for (const card of cards) card.path = newPath;
		this.byPath.set(newPath, cards);
	}

	paths(): string[] {
		return [...this.byPath.keys()];
	}

	get(id: string): ParsedCard | undefined {
		return this.byId.get(id);
	}

	has(id: string): boolean {
		return this.byId.has(id);
	}

	all(): ParsedCard[] {
		return [...this.byPath.values()].flat();
	}

	get size(): number {
		return this.byId.size;
	}
}
