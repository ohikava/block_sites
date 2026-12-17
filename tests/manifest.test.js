import test from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

async function readManifest() {
  return JSON.parse(await readFile(resolve(ROOT, 'manifest.json'), 'utf8'));
}

test('manifest configures the expected Manifest V3 entry points', async () => {
  const manifest = await readManifest();
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.background, {
    service_worker: 'src/background/service-worker.js',
    type: 'module',
  });
  assert.equal(manifest.action.default_popup, 'src/ui/popup.html');
  assert.equal(manifest.options_ui.page, 'src/ui/options.html');
  assert.equal(manifest.options_ui.open_in_tab, true);
});

test('manifest declares focused tracking, storage, alarms, and host-aware DNR permissions', async () => {
  const manifest = await readManifest();
  assert.deepEqual(
    [...manifest.permissions].sort(),
    ['alarms', 'declarativeNetRequestWithHostAccess', 'storage', 'tabs', 'offscreen'].sort(),
  );
  assert.deepEqual([...manifest.host_permissions].sort(), ['http://*/*', 'https://*/*']);
});

test('blocked page is the only web-accessible UI entry point', async () => {
  const manifest = await readManifest();
  assert.deepEqual(manifest.web_accessible_resources, [
    { resources: ['src/ui/blocked.html'], matches: ['http://*/*', 'https://*/*'] },
  ]);
});

test('all manifest and HTML entry points exist and use local resources only', async () => {
  const manifest = await readManifest();
  const entries = [
    manifest.background.service_worker,
    manifest.action.default_popup,
    manifest.options_ui.page,
    ...manifest.declarative_net_request.rule_resources.map((ruleset) => ruleset.path),
    ...manifest.web_accessible_resources.flatMap((group) => group.resources),
  ];

  for (const entry of new Set(entries)) await access(resolve(ROOT, entry));

  for (const htmlPath of [manifest.action.default_popup, manifest.options_ui.page, 'src/ui/blocked.html']) {
    const html = await readFile(resolve(ROOT, htmlPath), 'utf8');
    assert.doesNotMatch(html, /<(?:script|link)[^>]+(?:src|href)=["']https?:\/\//i);
    const references = [...html.matchAll(/<(?:script|link)[^>]+(?:src|href)=["']([^"']+)["']/gi)]
      .map((match) => match[1])
      .filter((reference) => !reference.startsWith('#'));
    for (const reference of references) {
      await access(resolve(ROOT, dirname(htmlPath), reference));
    }
  }
});
