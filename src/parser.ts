import { hash, normalize } from './hash.ts';

/**
 * A flashcard found in a note.
 *
 * Syntax (an Obsidian callout of type `card`):
 *
 *   > [!card]- Question
 *   > Answer, may span
 *   > several lines.
 *
 * Without a title, the body is split at a `---` line:
 *
 *   > [!card]-
 *   > A longer question
 *   > ---
 *   > The answer
 *
 * With the callout metadata `reverse` the card is also asked back to front:
 *
 *   > [!card|reverse]- Hund
 *   > dog
 */
export interface ParsedCard {
	/** Stable id derived from the question text. */
	id: string;
	path: string;
	/** 0-based line of the callout header. */
	line: number;
	question: string;
	answer: string;
	answerHash: string;
	/** True for the back-to-front copy of a `reverse` card (question and answer swapped). */
	reversed: boolean;
}

const HEADER = /^>[ \t]*\[!card(?:\|([^\]]*))?\][+-]?[ \t]*(.*)$/i;
const SEPARATOR = /^[ \t]*-{3,}[ \t]*$/;
const FENCE = /^[ \t]*(`{3,}|~{3,})/;

export function parseCards(text: string, path: string): ParsedCard[] {
	const lines = text.split(/\r?\n/);
	const cards: ParsedCard[] = [];
	const seen = new Map<string, number>();
	let fence: string | null = null;

	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		const fenceMatch = FENCE.exec(line);
		if (fence) {
			if (fenceMatch && fenceMatch[1][0] === fence[0] && fenceMatch[1].length >= fence.length) fence = null;
			continue;
		}
		if (fenceMatch) {
			fence = fenceMatch[1];
			continue;
		}

		const header = HEADER.exec(line);
		if (!header) continue;

		const body: string[] = [];
		let j = i + 1;
		while (j < lines.length && lines[j].startsWith('>')) {
			body.push(lines[j].replace(/^> ?/, ''));
			j++;
		}

		const content = splitCard(header[2].trim(), body);
		if (content) {
			const add = (question: string, answer: string, reversed: boolean) => {
				// The reverse copy is keyed by its own question (the front's answer), so editing
				// one side never resets the progress of the other direction.
				const base = hash((reversed ? 'reverse:' : '') + normalize(question));
				const n = (seen.get(base) ?? 0) + 1;
				seen.set(base, n);
				cards.push({
					id: n === 1 ? base : `${base}-${n}`,
					path,
					line: i,
					question,
					answer,
					answerHash: hash(normalize(answer)),
					reversed,
				});
			};
			add(content.question, content.answer, false);
			if (isReverse(header[1])) add(content.answer, content.question, true);
		}
		i = j - 1;
	}
	return cards;
}

export function isReverse(metadata: string | undefined): boolean {
	return !!metadata && metadata.split(/[|,\s]+/).some((m) => m.toLowerCase() === 'reverse');
}

function splitCard(title: string, body: string[]): { question: string; answer: string } | null {
	let question: string;
	let answer: string;
	if (title) {
		question = title;
		answer = trimBlankLines(body).join('\n');
	} else {
		const sep = body.findIndex((l) => SEPARATOR.test(l));
		if (sep < 0) return null;
		question = trimBlankLines(body.slice(0, sep)).join('\n');
		answer = trimBlankLines(body.slice(sep + 1)).join('\n');
	}
	if (!question.trim() || !answer.trim()) return null;
	return { question, answer };
}

function trimBlankLines(lines: string[]): string[] {
	let start = 0;
	let end = lines.length;
	while (start < end && !lines[start].trim()) start++;
	while (end > start && !lines[end - 1].trim()) end--;
	return lines.slice(start, end);
}

/** Cheap pre-check so files without cards are never fully parsed. */
export function mayContainCards(text: string): boolean {
	return /\[!card[\]|]/i.test(text);
}
