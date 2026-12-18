'use strict';

// Three-way merge of Planner data, used when more than one computer shares a data folder.
//
//   base    what both sides last had in common
//   mine    this computer's data
//   theirs  the other side's data (the shared file, or another window's save)
//
// Lists, tasks and notes are matched by id, so adding, editing, moving and deleting
// on two computers at once all survive. Only when both sides changed the very same
// field does one side win: `mine`. An edit beats a delete, so nothing typed is lost.
// Which page, list or note is open (and the zoom) belongs to each computer and is
// never taken from `theirs`.

const LOCAL_KEYS = ['activeListId', 'activeReminderListId', 'activeNoteId'];
const LOCAL_UI_KEYS = ['page', 'zoom', 'activeTaskListId'];

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const hasIds = a => Array.isArray(a) && a.length > 0 && a.every(x => isObj(x) && typeof x.id === 'string');

/** JSON with sorted keys, so key order never makes two equal values look different. */
function stable(v) {
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
  if (isObj(v)) return '{' + Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
  return JSON.stringify(v === undefined ? null : v);
}
const eq = (a, b) => a === b || stable(a) === stable(b);

function merge3(base, mine, theirs) {
  if (eq(mine, theirs)) return mine;
  if (base !== undefined && eq(base, mine)) return theirs;
  if (base !== undefined && eq(base, theirs)) return mine;
  if (isObj(mine) && isObj(theirs)) return mergeObj(isObj(base) ? base : undefined, mine, theirs);
  if ((hasIds(mine) || hasIds(theirs)) && Array.isArray(mine) && Array.isArray(theirs) && (!mine.length || hasIds(mine)) && (!theirs.length || hasIds(theirs))) {
    return mergeById(hasIds(base) ? base : [], mine, theirs, base !== undefined);
  }
  return mine;
}

function mergeObj(base, mine, theirs) {
  const out = {};
  const keys = new Set([...Object.keys(mine), ...Object.keys(theirs)]);
  for (const k of keys) {
    const inM = k in mine, inT = k in theirs, inB = !!base && k in base;
    if (inM && inT) out[k] = merge3(inB ? base[k] : undefined, mine[k], theirs[k]);
    else if (inM) { if (!inB || !eq(base[k], mine[k])) out[k] = mine[k]; } // theirs deleted it; keep only if mine changed it
    else if (!inB || !eq(base[k], theirs[k])) out[k] = theirs[k];
  }
  return out;
}

function mergeById(base, mine, theirs, haveBase) {
  const B = new Map(base.map(x => [x.id, x]));
  const M = new Map(mine.map(x => [x.id, x]));
  const T = new Map(theirs.map(x => [x.id, x]));
  const ids = a => a.map(x => x.id);
  // Keep the order of whichever side rearranged; slot the other side's new items in after their neighbour.
  const mineMoved = !haveBase || !eq(ids(base).filter(id => M.has(id)), ids(mine).filter(id => B.has(id)));
  const [first, second] = mineMoved ? [mine, theirs] : [theirs, mine];
  const order = ids(first);
  const seen = new Set(order);
  let prev = null;
  for (const id of ids(second)) {
    if (!seen.has(id)) {
      const at = prev === null ? 0 : order.indexOf(prev) + 1;
      order.splice(at, 0, id);
      seen.add(id);
    }
    prev = id;
  }
  const out = [];
  for (const id of order) {
    const b = B.get(id), m = M.get(id), t = T.get(id);
    if (m && t) out.push(merge3(b, m, t));
    else if (m) { if (!b || !eq(b, m)) out.push(m); }
    else if (t) { if (!b || !eq(b, t)) out.push(t); }
  }
  return out;
}

const strip = d => { if (!isObj(d)) return d; const { meta, ...rest } = d; return rest; };

/** Merge whole Planner data files. `base` may be null (two files meeting for the first time: keep everything). */
function mergePlanner(base, mine, theirs) {
  const b = base ? strip(base) : undefined;
  const m = strip(mine), t = strip(theirs);
  const out = merge3(b, m, t);
  if (!isObj(out)) return m;

  // A task (or note) moved on one side and moved or edited on the other can show up twice:
  // keep it where `mine` has it, with both sides' edits.
  const tasksOf = d => { const map = new Map(); for (const l of (d && Array.isArray(d.lists) ? d.lists : [])) for (const x of (Array.isArray(l.tasks) ? l.tasks : [])) if (x && x.id) map.set(x.id, { task: x, list: l.id }); return map; };
  if (Array.isArray(out.lists)) {
    const bT = tasksOf(b), mT = tasksOf(m), tT = tasksOf(t);
    const count = new Map();
    for (const l of out.lists) for (const x of (Array.isArray(l.tasks) ? l.tasks : [])) count.set(x.id, (count.get(x.id) || 0) + 1);
    const kept = new Set();
    // Where each doubled task stays: the list `mine` has it in, if that list still holds it.
    const keepIn = new Map();
    for (const [id, n] of count) {
      if (n < 2) continue;
      const home = (mT.get(id) || tT.get(id)).list;
      const holders = out.lists.filter(l => (l.tasks || []).some(x => x.id === id)).map(l => l.id);
      keepIn.set(id, holders.includes(home) ? home : holders[0]);
    }
    out.lists = out.lists.map(l => {
      if (!Array.isArray(l.tasks)) return l;
      return { ...l, tasks: l.tasks.flatMap(x => {
        if (!keepIn.has(x.id)) return [x];
        if (kept.has(x.id) || keepIn.get(x.id) !== l.id) return [];
        kept.add(x.id);
        const bx = bT.get(x.id), mx = mT.get(x.id), tx = tT.get(x.id);
        return [mx && tx ? merge3(bx && bx.task, mx.task, tx.task) : x];
      }) };
    });
  }
  for (const k of LOCAL_KEYS) { if (k in m) out[k] = m[k]; else delete out[k]; }
  if (isObj(m.ui) && isObj(out.ui)) for (const k of LOCAL_UI_KEYS) { if (k in m.ui) out.ui[k] = m.ui[k]; else delete out.ui[k]; }
  if (mine && mine.meta) out.meta = mine.meta;
  return out;
}

/** Same content, ignoring when and by which version it was saved. */
const sameData = (a, b) => eq(strip(a), strip(b));

/** Nothing typed yet: no tasks, and no note with text. */
function isBlank(d) {
  if (!isObj(d)) return true;
  const lists = Array.isArray(d.lists) ? d.lists : [];
  const notes = Array.isArray(d.notes) ? d.notes : [];
  return lists.every(l => !(l.tasks || []).length) && notes.every(n => !String(n.html || '').replace(/<[^>]*>|&nbsp;|\s/g, ''));
}

module.exports = { merge3, mergePlanner, sameData, isBlank, stable };
