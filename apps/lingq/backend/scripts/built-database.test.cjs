const assert = require('node:assert/strict');
const test = require('node:test');
const { closeDatabase, getDatabase } = require('../dist/db/database.js');

test('the built backend can initialize a fresh database', () => {
  try {
    const database = getDatabase(':memory:');
    assert.deepEqual(database.prepare('SELECT COUNT(*) AS count FROM users').get(), { count: 0 });
  } finally {
    closeDatabase();
  }
});
