'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const { mergePlanner, isBlank, sameData } = require('../src/main/merge');

const t = (id, title, extra = {}) => ({ id, title, done: false, ...extra });
const data = (lists, extra = {}) => ({ version: 1, lists, notes: [{ id: 'n1', title: 'Note 1', html: '' }], ui: { page: 'tasks', zoom: 1, panelWidth: 360 }, activeListId: 'A', ...extra });
const clone = v => structuredClone(v);
const titles = (d, id) => d.lists.find(l => l.id === id).tasks.map(x => x.title);

const base = data([{ id: 'A', name: 'Home', tasks: [t('1', 'Milk'), t('2', 'Bills')] }, { id: 'B', name: 'Work', tasks: [t('3', 'Email')] }]);

test('tasks added on both computers are all kept', () => {
  const mine = clone(base); mine.lists[0].tasks.push(t('4', 'Bread'));
  const theirs = clone(base); theirs.lists[0].tasks.push(t('5', 'Eggs'));
  assert.deepEqual(titles(mergePlanner(base, mine, theirs), 'A').sort(), ['Bills', 'Bread', 'Eggs', 'Milk']);
});

test('an edit on one side and a tick on the other both survive', () => {
  const mine = clone(base); mine.lists[0].tasks[0].title = 'Oat milk';
  const theirs = clone(base); theirs.lists[0].tasks[0].done = true;
  const out = mergePlanner(base, mine, theirs);
  assert.deepEqual(out.lists[0].tasks[0], t('1', 'Oat milk', { done: true }));
});

test('a delete on one side goes through, unless the other side edited it', () => {
  const mine = clone(base); mine.lists[0].tasks.splice(1, 1);
  assert.deepEqual(titles(mergePlanner(base, mine, clone(base)), 'A'), ['Milk']);
  const theirs = clone(base); theirs.lists[0].tasks[1].title = 'Bills!';
  assert.deepEqual(titles(mergePlanner(base, mine, theirs), 'A'), ['Milk', 'Bills!']);
});

test('a task moved to another list is not doubled', () => {
  const mine = clone(base); mine.lists[1].tasks.push(mine.lists[0].tasks.shift());
  const theirs = clone(base); theirs.lists[0].tasks[0].done = true;
  const out = mergePlanner(base, mine, theirs);
  assert.deepEqual(titles(out, 'A'), ['Bills']);
  assert.deepEqual(out.lists[1].tasks.map(x => [x.title, x.done]), [['Email', false], ['Milk', true]]);
});

test('moved to different lists on each side: one copy, where this computer put it', () => {
  const mine = clone(base); mine.lists[1].tasks.push(mine.lists[0].tasks.shift());
  const theirs = clone(base); theirs.lists.push({ id: 'C', name: 'Later', tasks: [theirs.lists[0].tasks.shift()] });
  const out = mergePlanner(base, mine, theirs);
  const all = out.lists.flatMap(l => l.tasks.map(x => x.id));
  assert.equal(all.filter(id => id === '1').length, 1);
  assert.ok(titles(out, 'B').includes('Milk'));
});

test('reordering on one side and adding on the other', () => {
  const mine = clone(base); mine.lists[0].tasks.reverse();
  const theirs = clone(base); theirs.lists[0].tasks.splice(1, 0, t('9', 'Soap'));
  assert.deepEqual(titles(mergePlanner(base, mine, theirs), 'A'), ['Bills', 'Milk', 'Soap']);
});

test('lists and notes merge by id too', () => {
  const mine = clone(base); mine.lists.push({ id: 'C', name: 'Mine', tasks: [] }); mine.notes[0].html = '<p>hi</p>';
  const theirs = clone(base); theirs.lists.splice(1, 1); theirs.notes.push({ id: 'n2', title: 'Note 2', html: '' });
  const out = mergePlanner(base, mine, theirs);
  assert.deepEqual(out.lists.map(l => l.id), ['A', 'C']);
  assert.deepEqual(out.notes.map(n => [n.id, n.html]), [['n1', '<p>hi</p>'], ['n2', '']]);
});

test('open page, list and zoom stay this computer’s own', () => {
  const mine = clone(base); mine.ui.zoom = 1.25;
  const theirs = clone(base); theirs.ui = { ...theirs.ui, page: 'notes', zoom: .8, panelWidth: 400 }; theirs.activeListId = 'B';
  const out = mergePlanner(base, mine, theirs);
  assert.equal(out.ui.page, 'tasks'); assert.equal(out.ui.zoom, 1.25); assert.equal(out.activeListId, 'A');
  assert.equal(out.ui.panelWidth, 400);
});

test('with no common base nothing is lost', () => {
  const theirs = data([{ id: 'X', name: 'Other', tasks: [t('7', 'Car')] }]);
  const out = mergePlanner(null, clone(base), theirs);
  assert.deepEqual(out.lists.map(l => l.id).sort(), ['A', 'B', 'X']);
});

test('blank and same-content checks', () => {
  assert.ok(isBlank(data([{ id: 'A', name: 'Tasks', tasks: [] }])));
  assert.ok(!isBlank(base));
  assert.ok(sameData({ ...base, meta: { savedAt: 1 } }, { ...clone(base), meta: { savedAt: 2 } }));
});
