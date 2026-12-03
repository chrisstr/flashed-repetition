import { DefaultScheduler, Rating, State, type DefaultSchedulerCard } from 'ts-fsrs';

export type FsrsCard = DefaultSchedulerCard;
export type Grade = 1 | 2 | 3 | 4;
export const GRADES: readonly Grade[] = [Rating.Again, Rating.Hard, Rating.Good, Rating.Easy] as Grade[];
export { State };

/** JSON-safe form of an FSRS card, as stored in data.json. */
export type SerializedCard = Omit<FsrsCard, 'dueAt' | 'lastReviewAt'> & {
	dueAt: string;
	lastReviewAt: string | null;
};

export interface SchedulerOptions {
	desiredRetention: number;
	maximumInterval: number;
}

type Engine = DefaultScheduler<'FSRS-7'>;

export class CardScheduler {
	private readonly engine: Engine;

	private constructor(engine: Engine) {
		this.engine = engine;
	}

	static async create(options: SchedulerOptions): Promise<CardScheduler> {
		const engine = await DefaultScheduler<'FSRS-7'>({
			version: 'FSRS-7',
			desiredRetention: options.desiredRetention,
			maximumInterval: options.maximumInterval,
			enableFuzz: true,
		});
		return new CardScheduler(engine);
	}

	newCard(now: Date): FsrsCard {
		return this.engine.newCard({ now });
	}

	/** Due date for each possible answer, without changing anything. */
	preview(card: FsrsCard, now: Date): Record<Grade, Date> {
		const out = {} as Record<Grade, Date>;
		for (const item of this.engine.preview({ card, now })) {
			out[item.grade as Grade] = item.card.dueAt;
		}
		return out;
	}

	review(card: FsrsCard, grade: Grade, now: Date): FsrsCard {
		return this.engine.review({ card, grade, now }).card;
	}
}

export function serializeCard(card: FsrsCard): SerializedCard {
	return {
		...card,
		dueAt: card.dueAt.toISOString(),
		lastReviewAt: card.lastReviewAt ? card.lastReviewAt.toISOString() : null,
	};
}

export function deserializeCard(card: SerializedCard): FsrsCard {
	return {
		...card,
		dueAt: new Date(card.dueAt),
		lastReviewAt: card.lastReviewAt ? new Date(card.lastReviewAt) : null,
	} as FsrsCard;
}
