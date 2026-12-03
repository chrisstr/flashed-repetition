import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCards } from '../src/parser.ts';

test('title is the question, body the answer', () => {
	const cards = parseCards('Text\n\n> [!card]- Hauptstadt von Frankreich?\n> Paris\n> an der Seine\n\nMehr', 'a.md');
	assert.equal(cards.length, 1);
	assert.equal(cards[0].question, 'Hauptstadt von Frankreich?');
	assert.equal(cards[0].answer, 'Paris\nan der Seine');
	assert.equal(cards[0].line, 2);
});

test('fold markers and case are accepted', () => {
	const md = '> [!CARD]+ A\n> 1\n\n> [!card] B\n> 2\n\n>[!card]- C\n>3';
	assert.deepEqual(
		parseCards(md, 'a.md').map((c) => [c.question, c.answer]),
		[['A', '1'], ['B', '2'], ['C', '3']],
	);
});

test('untitled card splits at ---', () => {
	const md = '> [!card]-\n> Lange Frage\n> zweite Zeile\n> ---\n> Antwort';
	const [card] = parseCards(md, 'a.md');
	assert.equal(card.question, 'Lange Frage\nzweite Zeile');
	assert.equal(card.answer, 'Antwort');
});

test('incomplete cards are skipped', () => {
	assert.equal(parseCards('> [!card]- Nur Frage\n>\n', 'a.md').length, 0);
	assert.equal(parseCards('> [!card]-\n> ohne Trenner', 'a.md').length, 0);
});

test('cards in code fences are ignored', () => {
	const md = '```md\n> [!card]- Beispiel\n> nicht echt\n```\n\n> [!card]- Echt\n> ja';
	assert.deepEqual(parseCards(md, 'a.md').map((c) => c.question), ['Echt']);
});

test('ids depend on the question only and are stable', () => {
	const a = parseCards('> [!card] Frage\n> Antwort 1', 'a.md')[0];
	const b = parseCards('Vorher\n\n> [!card]   Frage  \n> Antwort 2', 'b/c.md')[0];
	assert.equal(a.id, b.id);
	assert.notEqual(a.answerHash, b.answerHash);
});

test('duplicate questions in one note get distinct ids', () => {
	const cards = parseCards('> [!card] Q\n> 1\n\n> [!card] Q\n> 2', 'a.md');
	assert.equal(new Set(cards.map((c) => c.id)).size, 2);
});

test('other callouts are not cards', () => {
	assert.equal(parseCards('> [!note] Hinweis\n> text\n\n> [!cards] x\n> y', 'a.md').length, 0);
});

test('reverse cards produce a second, swapped card', () => {
	const cards = parseCards('> [!card|reverse]- Hund\n> dog', 'a.md');
	assert.deepEqual(cards.map((c) => [c.question, c.answer, c.reversed]), [
		['Hund', 'dog', false],
		['dog', 'Hund', true],
	]);
	assert.notEqual(cards[0].id, cards[1].id);
	assert.equal(parseCards('> [!card|other]- Hund\n> dog', 'a.md').length, 1);
});

test('editing one side keeps the other direction id', () => {
	const [, r1] = parseCards('> [!card|reverse] Hund\n> dog', 'a.md');
	const [, r2] = parseCards('> [!card|reverse] Der Hund\n> dog', 'a.md');
	assert.equal(r1.id, r2.id);
});

test('a symmetric card does not collide with its reverse', () => {
	const cards = parseCards('> [!card|reverse] x\n> x', 'a.md');
	assert.equal(new Set(cards.map((c) => c.id)).size, 2);
});

test('notes with only reverse cards pass the pre-check', async () => {
	const { mayContainCards } = await import('../src/parser.ts');
	assert.ok(mayContainCards('> [!card|reverse]- Hund\n> dog'));
	assert.ok(mayContainCards('> [!card]- Q\n> A'));
	assert.ok(!mayContainCards('> [!cards] x'));
});
