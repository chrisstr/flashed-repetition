import assert from 'node:assert/strict';
import { test } from 'node:test';
import { composeCards, toggleReverse } from '../src/compose.ts';
import { parseCards } from '../src/parser.ts';

test('empty selection gives a template with cursor on the question', () => {
	const r = composeCards('');
	assert.equal(r.text, '> [!card]- \n> ');
	assert.deepEqual(r.cursor, { line: 0, ch: 11 });
});

test('Q :: A lines become one card each', () => {
	const r = composeCards('- Hund :: dog\n- Katze :: cat\n');
	const cards = parseCards(r.text, 'a.md');
	assert.deepEqual(cards.map((c) => [c.question, c.answer]), [['Hund', 'dog'], ['Katze', 'cat']]);
});

test('first line question, rest answer; bullets and headings are stripped', () => {
	const r = composeCards('## Was ist FSRS?\n\nEin Algorithmus\n\n- mit Stabilität\n- und Schwierigkeit');
	const [card] = parseCards(r.text, 'a.md');
	assert.equal(card.question, 'Was ist FSRS?');
	assert.equal(card.answer, 'Ein Algorithmus\n\n- mit Stabilität\n- und Schwierigkeit');
});

test('single line becomes question with cursor in the answer line', () => {
	const r = composeCards('Was ist 2+2?');
	assert.equal(r.text, '> [!card]- Was ist 2+2?\n> ');
	assert.deepEqual(r.cursor, { line: 1, ch: 2 });
});

test('Q ::: A lines become reverse cards', () => {
	const r = composeCards('Hund ::: dog\nKatze :: cat');
	const cards = parseCards(r.text, 'a.md');
	assert.deepEqual(cards.map((c) => [c.question, c.reversed]), [['Hund', false], ['dog', true], ['Katze', false]]);
});

test('toggleReverse finds the header above the cursor and flips it', () => {
	const lines = ['Text', '> [!card]- Hund', '> dog', '> mehr'];
	const get = (i: number) => lines[i] ?? '';
	assert.deepEqual(toggleReverse(get, 3), { line: 1, text: '> [!card|reverse]- Hund', reverse: true });
	lines[1] = '> [!card|reverse|wide]- Hund';
	assert.deepEqual(toggleReverse(get, 2), { line: 1, text: '> [!card|wide]- Hund', reverse: false });
	assert.equal(toggleReverse(get, 0), null);
});
