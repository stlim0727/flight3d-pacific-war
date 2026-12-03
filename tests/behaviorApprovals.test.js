import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const readJson = relative => JSON.parse(readFileSync(new URL(relative, import.meta.url)));

const hasMatchingApproval = (policy, entry) => policy.approvals.some(approval =>
  approval.kind === entry?.kind && approval.abiVersion === entry?.abiVersion && approval.sha256 === entry?.sha256);

test('published Long Final guests have a matching versioned approval', () => {
  const policy = readJson('../behavior-approvals.json');
  const manifestUrl = new URL('../addons/pacific/scenario/cv6-long-final/addon.json', import.meta.url);
  const { scenario } = JSON.parse(readFileSync(manifestUrl));
  assert.equal(policy.schemaVersion, 1);
  for (const guest of [scenario.behavior, scenario.effects, scenario.pilotProgram]) {
    assert.ok(hasMatchingApproval(policy, guest));
  }
});

test('published Midway 4v4 flight UI controller has a matching versioned approval', () => {
  const policy = readJson('../behavior-approvals.json');
  const { scenario } = readJson('../addons/pacific/scenario/midway-4v4/addon.json');
  assert.equal(policy.schemaVersion, 1);
  assert.ok(hasMatchingApproval(policy, scenario.uiController));
});
