import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CardIndex } from '../src/card-index.ts';
import { buildSession, deckTree, inDeck, isDisabled, type ScheduleInfo } from '../src/decks.ts';
import { parseCards } from '../src/parser.ts';
import { carryOverEdits, pruneOrphans, type StoredProgress } from '../src/store.ts';

const now = new Date('2026-12-03T12:00:00');
const card = (q: string, a = 'x') => `> [!card] ${q}\n> ${a}\n\n`;

function setup() {
	const index = new CardIndex();
	index.setFile('Sprachen/Spanisch/Vokabeln.md', parseCards(card('uno') + card('dos') + card('tres'), 'Sprachen/Spanisch/Vokabeln.md'));
	index.setFile('Sprachen/Latein.md', parseCards(card('amo'), 'Sprachen/Latein.md'));
	index.setFile('Mathe.md', parseCards(card('2+2'), 'Mathe.md'));
	return index;
}

test('folder decks include subfolders', () => {
	assert.ok(inDeck('Sprachen/Spanisch/V.md', { kind: 'folder', path: 'Sprachen' }));
	assert.ok(!inDeck('Sprachensammlung/V.md', { kind: 'folder', path: 'Sprachen' }));
	assert.ok(inDeck('Mathe.md', { kind: 'folder', path: '' }));
});

test('deck tree lists folders and notes with recursive counts', () => {
	const index = setup();
	const tree = deckTree(index.all(), () => undefined, now);
	assert.deepEqual(
		tree.map((n) => [n.kind, n.path, n.depth, n.total, n.new]),
		[
			['folder', 'Sprachen', 0, 4, 4],
			['folder', 'Sprachen/Spanisch', 1, 3, 3],
			['file', 'Sprachen/Spanisch/Vokabeln.md', 2, 3, 3],
			['file', 'Sprachen/Latein.md', 1, 1, 1],
			['file', 'Mathe.md', 0, 1, 1],
		],
	);
});

test('switched-off folders exclude everything inside, but keep the total', () => {
	const index = setup();
	const off = new Set(['Sprachen/Spanisch']);
	assert.ok(isDisabled('Sprachen/Spanisch/Vokabeln.md', off));
	assert.ok(!isDisabled('Sprachen/Spanisch2/x.md', off));
	const tree = deckTree(index.all(), () => undefined, now, off);
	const by = Object.fromEntries(tree.map((n) => [n.path, n]));
	assert.deepEqual([by['Sprachen'].total, by['Sprachen'].active, by['Sprachen'].new], [4, 1, 1]);
	assert.equal(by['Sprachen/Spanisch'].off, true);
	assert.equal(by['Sprachen/Spanisch/Vokabeln.md'].inheritedOff, true);
	assert.equal(by['Sprachen/Spanisch/Vokabeln.md'].new, 0);
});

test('session: due reviews first, then limited new cards', () => {
	const index = setup();
	const [uno, dos] = index.all();
	const sched: Record<string, ScheduleInfo> = {
		[uno.id]: { dueAt: new Date('2026-12-01T00:00:00'), learning: false },
		[dos.id]: { dueAt: new Date('2026-12-20T00:00:00'), learning: false },
	};
	const s = buildSession(index.all(), (id) => sched[id], { kind: 'all' }, now, 2);
	assert.equal(s.current(now), uno.id);
	assert.deepEqual(s.counts(), { new: 2, review: 1, learning: 0 });
});

test('session: Again brings the card back later today, undo restores', () => {
	const index = setup();
	const s = buildSession(index.all(), () => undefined, { kind: 'file', path: 'Mathe.md' }, now, 10);
	const id = s.current(now)!;
	s.answer(id, { dueAt: new Date(now.getTime() + 60_000), learning: true }, now);
	assert.deepEqual(s.counts(), { new: 0, review: 0, learning: 1 });
	// queue empty → learning card is shown early (learn-ahead)
	assert.equal(s.current(now), id);
	s.answer(id, { dueAt: new Date('2026-12-09T12:00:00'), learning: false }, now);
	assert.equal(s.current(now), null);
	assert.equal(s.reviewed, 2);
	s.undo();
	assert.equal(s.current(now), id);
	assert.equal(s.reviewed, 1);
});

test('progress follows a card whose question was edited', () => {
	const index = new CardIndex();
	index.setFile('a.md', parseCards(card('Hauptstadt Frankreich', 'Paris'), 'a.md'));
	const oldId = index.all()[0].id;
	const progress: Record<string, StoredProgress> = {
		[oldId]: { card: {} as never, path: 'a.md', answerHash: index.all()[0].answerHash },
	};
	const change = index.setFile('a.md', parseCards(card('Was ist die Hauptstadt von Frankreich?', 'Paris'), 'a.md'));
	assert.ok(carryOverEdits(change, progress));
	const newId = index.all()[0].id;
	assert.notEqual(newId, oldId);
	assert.ok(progress[newId]);
	assert.equal(progress[oldId], undefined);
});

test('same question in two notes gets distinct ids', () => {
	const index = new CardIndex();
	index.setFile('a.md', parseCards(card('Q'), 'a.md'));
	index.setFile('b.md', parseCards(card('Q'), 'b.md'));
	assert.equal(index.size, 2);
});

test('orphans are kept for a grace period, then pruned', () => {
	const index = new CardIndex();
	const progress: Record<string, StoredProgress> = { gone: { card: {} as never, path: 'x.md', answerHash: '' } };
	pruneOrphans(progress, index, now);
	assert.ok(progress.gone.missingSince);
	pruneOrphans(progress, index, new Date('2026-12-20T00:00:00'));
	assert.ok(progress.gone);
	pruneOrphans(progress, index, new Date('2027-02-01T00:00:00'));
	assert.equal(progress.gone, undefined);
});
