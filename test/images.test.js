'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Images, usedImageIds, GRACE_MS } = require('../src/main/images');

const quiet = { info() {}, warn() {}, error() {} };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'planner-img-'));

test('saves a picture and its small copy, refuses bad names and big files', () => {
  const img = new Images(tmp(), { log: quiet });
  img.save('abc123def', 'png', new Uint8Array([1, 2, 3]), new Uint8Array([4]));
  assert.ok(fs.existsSync(path.join(img.dir, 'abc123def.png')));
  assert.ok(fs.existsSync(path.join(img.dir, 'abc123def.thumb.webp')));
  assert.throws(() => img.save('../evil', 'png', new Uint8Array([1])));
  assert.throws(() => img.save('abc123def', 'exe', new Uint8Array([1])));
  assert.throws(() => img.save('abc123def', 'png', new Uint8Array(2 * 1024 * 1024 + 1)));
  assert.equal(img.file('../planner-data.json'), null);
  assert.equal(img.file('abc123def.thumb.webp'), path.join(img.dir, 'abc123def.thumb.webp'));
});

test('prune removes only pictures nothing uses, and not brand-new ones', () => {
  const img = new Images(tmp(), { log: quiet });
  img.save('keep111', 'png', new Uint8Array([1]));
  img.save('gone222', 'jpg', new Uint8Array([1]), new Uint8Array([2]));
  img.save('fresh33', 'png', new Uint8Array([1]));
  const later = Date.now() + GRACE_MS + 1000;
  for (const n of ['keep111.png', 'gone222.jpg', 'gone222.thumb.webp']) fs.utimesSync(path.join(img.dir, n), new Date(0), new Date(0));
  const removed = img.prune(['keep111'], Date.now());
  assert.deepEqual(removed.sort(), ['gone222.jpg', 'gone222.thumb.webp']);
  assert.deepEqual(fs.readdirSync(img.dir).sort(), ['fresh33.png', 'keep111.png']);
  assert.deepEqual(img.prune(['keep111'], later), ['fresh33.png']);
});

test('usedImageIds reads every task, done or not', () => {
  assert.deepEqual(usedImageIds({ lists: [{ tasks: [{ image: { id: 'a1' } }, {}] }, { tasks: [{ done: true, image: { id: 'b2' } }] }] }), ['a1', 'b2']);
  assert.deepEqual(usedImageIds(null), []);
});
