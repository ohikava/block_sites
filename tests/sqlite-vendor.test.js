import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

test('bundled SQLite initializes in strict browser worker scope without Node globals', async () => {
  const source = await readFile(new URL('../src/vendor/sql-wasm.js', import.meta.url), 'utf8');
  const wasmBinary = await readFile(new URL('../src/vendor/sql-wasm.wasm', import.meta.url));
  const context = vm.createContext({ console, WebAssembly, crypto, setTimeout, clearTimeout });
  context.self = { location: { href: 'chrome-extension://test/src/background/service-worker.js' } };
  context.importScripts = () => { throw new Error('Module service workers cannot importScripts'); };
  const init = vm.runInContext(`'use strict';\n${source.replace('export default initSqlJs;', '')}\ninitSqlJs;`, context);
  const SQL = await init({ wasmBinary });
  const db = new SQL.Database();
  try {
    db.run('CREATE TABLE test (value INTEGER); INSERT INTO test VALUES (42)');
    assert.equal(db.exec('SELECT value FROM test')[0].values[0][0], 42);
  } finally { db.close(); }
});
