'use strict';

// Data migrations.
//
// The saved data carries a `version` number (the schema version). When an update
// changes the shape of the data, bump SCHEMA_VERSION and add a function to
// MIGRATIONS that upgrades data from the previous version. On launch, every
// migration between the saved version and SCHEMA_VERSION runs in order, after a
// backup of the original file has been written.
//
// Rules for writing a migration:
//   - Never delete user content. Rename or move fields, and keep unknown fields.
//   - Each step must work on the output of the step before it, nothing newer.
//   - Add a test for it in test/migrate.test.js.

const SCHEMA_VERSION = 1;

const MIGRATIONS = {
  // Version 0 is data with no version number. Version 1 is the shape used by
  // the original browser Planner.html: { version, theme, activeListId, lists }.
  1(data) {
    const lists = Array.isArray(data.lists) && data.lists.length
      ? data.lists
      : [{ id: newId(), name: 'Tasks', tasks: Array.isArray(data.tasks) ? data.tasks : [] }];
    return { ...data, lists, version: 1 };
  },

  // Example for the future:
  // 2(data) {
  //   return { ...data, version: 2, lists: data.lists.map(l => ({ ...l, colour: l.colour ?? null })) };
  // },
};

function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function defaultData() {
  const id = newId();
  return { version: SCHEMA_VERSION, theme: null, activeListId: id, lists: [{ id, name: 'Tasks', tasks: [] }] };
}

/**
 * Bring data up to SCHEMA_VERSION.
 * Returns { data, from, to, changed, newer }.
 * `newer` is true when the data was written by a newer version of the app;
 * it is returned untouched so nothing is lost.
 */
function migrate(input) {
  if (!input || typeof input !== 'object') {
    return { data: defaultData(), from: null, to: SCHEMA_VERSION, changed: true, newer: false };
  }
  const from = Number.isInteger(input.version) ? input.version : 0;
  if (from > SCHEMA_VERSION) {
    return { data: input, from, to: from, changed: false, newer: true };
  }
  let data = structuredClone(input);
  for (let v = from + 1; v <= SCHEMA_VERSION; v++) {
    const step = MIGRATIONS[v];
    if (typeof step !== 'function') throw new Error(`Missing migration to version ${v}`);
    data = step(data);
    data.version = v;
  }
  return { data, from, to: SCHEMA_VERSION, changed: from !== SCHEMA_VERSION, newer: false };
}

module.exports = { SCHEMA_VERSION, MIGRATIONS, migrate, defaultData };
