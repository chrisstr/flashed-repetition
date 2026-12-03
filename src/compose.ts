/**
 * Turns plain text into card callouts, so creating cards is one command.
 *
 * - empty selection          → empty card template
 * - lines with `Q :: A`      → one card per line (`Q ::: A` → also asked in reverse)
 * - anything else            → first line is the question, the rest the answer
 */
export interface Composed {
	text: string;
	/** Where to put the cursor, relative to the start of `text`. */
	cursor: { line: number; ch: number };
}

const HEADER = '> [!card]- ';
const REVERSE_HEADER = '> [!card|reverse]- ';
const INLINE = /\s*:{2,3}\s*/;
const INLINE_REVERSE = /\s*:::\s*/;

export function composeCards(selection: string): Composed {
	const lines = selection.replace(/\r\n/g, '\n').split('\n');
	const nonEmpty = lines.filter((l) => l.trim());

	if (nonEmpty.length === 0) {
		return { text: `${HEADER}\n> `, cursor: { line: 0, ch: HEADER.length } };
	}

	if (nonEmpty.every((l) => INLINE.test(l))) {
		const blocks = nonEmpty.map((l) => {
			const reverse = INLINE_REVERSE.test(l);
			const [q, ...rest] = l.split(reverse ? INLINE_REVERSE : INLINE);
			const header = reverse ? REVERSE_HEADER : HEADER;
			return `${header}${cleanQuestion(q)}\n${quote(rest.join(reverse ? ' ::: ' : ' :: ').trim())}`;
		});
		const text = blocks.join('\n\n');
		const last = text.split('\n');
		return { text, cursor: { line: last.length - 1, ch: last[last.length - 1].length } };
	}

	const [first, ...rest] = trimBlank(lines);
	const question = cleanQuestion(first);
	const answer = trimBlank(rest);
	if (answer.length === 0) {
		return { text: `${HEADER}${question}\n> `, cursor: { line: 1, ch: 2 } };
	}
	const text = `${HEADER}${question}\n${quote(answer.join('\n'))}`;
	const out = text.split('\n');
	return { text, cursor: { line: out.length - 1, ch: out[out.length - 1].length } };
}

/** Drop list bullets, headings and checkboxes the question was written with. */
function cleanQuestion(line: string): string {
	return line
		.trim()
		.replace(/^#{1,6}\s+/, '')
		.replace(/^[-*+]\s+(\[.\]\s+)?/, '')
		.replace(/^\d+[.)]\s+/, '')
		.trim();
}

function quote(text: string): string {
	return text
		.split('\n')
		.map((l) => (l.trim() ? `> ${l}` : '>'))
		.join('\n');
}

function trimBlank(lines: string[]): string[] {
	let s = 0;
	let e = lines.length;
	while (s < e && !lines[s].trim()) s++;
	while (e > s && !lines[e - 1].trim()) e--;
	return lines.slice(s, e);
}

const CARD_HEADER = /^(>[ \t]*\[!card)(\|[^\]]*)?(\][+-]?.*)$/i;

/**
 * Switches the card around line `cursorLine` between one-way and reverse.
 * Returns the line to replace and its new text, or null if the cursor is not in a card.
 */
export function toggleReverse(
	getLine: (line: number) => string,
	cursorLine: number,
): { line: number; text: string; reverse: boolean } | null {
	for (let i = cursorLine; i >= 0 && getLine(i).startsWith('>'); i--) {
		const m = CARD_HEADER.exec(getLine(i));
		if (!m) continue;
		const meta = (m[2] ?? '').slice(1).split('|').filter((x) => x.trim());
		const has = meta.some((x) => x.trim().toLowerCase() === 'reverse');
		const next = has ? meta.filter((x) => x.trim().toLowerCase() !== 'reverse') : [...meta, 'reverse'];
		const metaText = next.length ? `|${next.join('|')}` : '';
		return { line: i, text: `${m[1]}${metaText}${m[3]}`, reverse: !has };
	}
	return null;
}
