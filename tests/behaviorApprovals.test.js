import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('both published Long Final guests have a matching versioned approval', () => {
  const readJson = relative => JSON.parse(readFileSync(new URL(relative, import.meta.url)));
  const policy = readJson('../behavior-approvals.json');
  const { scenario } = readJson('../addons/pacific/scenario/cv6-long-final/addon.json');
  assert.equal(policy.schemaVersion, 1);
  for (const { kind, abiVersion, sha256 } of [scenario.behavior, scenario.effects]) {
    assert.ok(policy.approvals.some(approval =>
      approval.kind === kind && approval.abiVersion === abiVersion && approval.sha256 === sha256));
  }
});
