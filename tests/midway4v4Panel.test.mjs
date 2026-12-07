import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { Worker as NodeWorker } from 'node:worker_threads';

const coreDir = path.resolve(process.env.FLIGHT3D_CORE_DIR ?? '../flight3d');
const fromCore = relative => import(pathToFileURL(path.join(coreDir, relative)));
const [
  { setBehaviorApprovalUrls },
  { createAddonBehaviorVm },
  { createScenarioFlightUiController, loadScenarioFlightUiController },
  { FlightUiPlanner },
  { getLanguage, setLanguage },
] = await Promise.all([
  fromCore('src/addons/runtime/loadApprovedAddonBehavior.js'),
  fromCore('src/addons/runtime/addonBehaviorVm.js'),
  fromCore('src/addons/ScenarioFlightUiController.js'),
  fromCore('src/ui/FlightUiPlanner.js'),
  fromCore('src/i18n/index.js'),
]);

const root = new URL('../', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('addons/pacific/scenario/midway-4v4/addon.json', root), 'utf8'));
const panelSource = await readFile(new URL('src/midway4v4Panel.js', root), 'utf8');
const behaviorApprovalsText = await readFile(new URL('behavior-approvals.json', root), 'utf8');
const policyUrl = 'https://pack.example/behavior-approvals.json';
const approvalUrls = new Set([policyUrl]);
test.beforeEach(() => setBehaviorApprovalUrls([policyUrl]));
test.after(() => setBehaviorApprovalUrls([]));

function createDomStub() {
  class StubClassList {
    constructor() { this.classes = new Set(); }
    add(...names) { for (const name of names) this.classes.add(name); }
    remove(...names) { for (const name of names) this.classes.delete(name); }
    contains(name) { return this.classes.has(name); }
  }
  class StubElement {
    constructor(tagName, ownerDocument) {
      this.tagName = tagName.toLowerCase();
      this.ownerDocument = ownerDocument;
      this.children = [];
      this.parentNode = null;
      this.listeners = new Map();
      this.attributes = new Map();
      this.classList = new StubClassList();
      this.textContent = '';
      this.type = '';
      this.disabled = false;
      this.hidden = false;
      this.open = false;
      this.tabIndex = 0;
      this.isContentEditable = false;
      this.isConnected = true;
      this.clientWidth = 760;
      this.clientHeight = 180;
      this.style = {
        values: new Map(),
        setProperty: (name, value) => this.style.values.set(name, value),
        removeProperty: name => this.style.values.delete(name),
      };
    }
    append(...nodes) { for (const node of nodes) this.insertBefore(node, null); }
    insertBefore(node, referenceNode) {
      if (node.parentNode) {
        const idx = node.parentNode.children.indexOf(node);
        if (idx !== -1) node.parentNode.children.splice(idx, 1);
      }
      node.parentNode = this;
      if (referenceNode && this.children.includes(referenceNode)) {
        this.children.splice(this.children.indexOf(referenceNode), 0, node);
      } else {
        this.children.push(node);
      }
      return node;
    }
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx !== -1) this.parentNode.children.splice(idx, 1);
      this.parentNode = null;
    }
    contains(node) {
      for (let current = node; current; current = current.parentNode) {
        if (current === this) return true;
      }
      return false;
    }
    closest(selector) {
      const tags = selector.split(',').map(part => part.trim().split('[')[0]);
      for (let current = this; current; current = current.parentNode) {
        if (tags.includes(current.tagName)) return current;
      }
      return null;
    }
    setAttribute(name, value) { this.attributes.set(name, String(value)); }
    getAttribute(name) { return this.attributes.get(name) ?? null; }
    set className(value) { this.classes = new Set(String(value).split(/\s+/).filter(Boolean)); }
    get className() { return [...this.classes].join(' '); }
    toggleAttribute(name, force) {
      const present = force ?? !this.attributes.has(name);
      if (present) this.attributes.set(name, '');
      else this.attributes.delete(name);
      return present;
    }
    focus() { this.ownerDocument.activeElement = this; }
    addEventListener(type, listener) {
      const list = this.listeners.get(type) ?? [];
      list.push(listener);
      this.listeners.set(type, list);
    }
    dispatchEvent(event) {
      for (const listener of this.listeners.get(event.type) ?? []) listener(event);
    }
    click() { this.dispatchEvent({ type: 'click', target: this }); }
  }
  const doc = {
    activeElement: null,
    documentElement: { lang: 'en' },
    body: null,
    createElement(tagName) { return new StubElement(tagName, doc); },
  };
  doc.body = doc.createElement('body');
  return { doc, host: doc.createElement('div') };
}

function createNodeWorker() {
  const url = pathToFileURL(path.join(coreDir, 'src/addons/runtime/addonBehavior.worker.js')).href;
  const node = new NodeWorker(`
    const { parentPort } = require('node:worker_threads');
    global.self = { postMessage: data => parentPort.postMessage(data) };
    import(${JSON.stringify(url)}).then(() => {
      parentPort.on('message', data => self.onmessage({ data }));
    });
  `, { eval: true });
  const worker = {
    postMessage: message => node.postMessage(message),
    terminate: () => node.terminate(),
  };
  node.on('message', data => worker.onmessage?.({ data }));
  node.on('error', error => worker.onerror?.(error));
  return worker;
}

test('midway-4v4 addon manifest pins exact disk SHA-256 for src/midway4v4Panel.js', () => {
  const actualSha = createHash('sha256').update(panelSource).digest('hex');
  assert.equal(manifest.scenario.uiController.sha256, actualSha);
  assert.equal(manifest.scenario.flightUi, undefined);
});

test('midway4v4Panel runs deterministically in QuickJS VM across locales and checkpoints', async () => {
  const vm = await createAddonBehaviorVm(panelSource, {
    kind: manifest.scenario.uiController.kind,
    capabilities: manifest.scenario.uiController.capabilities,
  }, 1, { maxSourceBytes: 16 * 1024, maxMessageBytes: 4096 });

  try {
    const obsKo = {
      locale: 'ko',
      friendlyCount: 4,
      hostileCount: 4,
      friendlySpotted: true,
      hostileSpotted: true,
      friendlyCanFight: true,
      hostileCanFight: true,
      finished: false,
      liveCount: 8,
      followed: { callsign: 'HELLCAT 1', faction: 'friendly', aircraftId: 'f6f-hellcat', alive: true, canTakeControl: true },
    };

    const first = vm.step(0, obsKo);
    assert.equal(first.command.title, 'Midway 4v4 Dogfight');
    assert.equal(first.command.foldable, true);
    assert.equal(first.command.essential, true);
    assert.equal(first.command.lines.length, 3);
    assert.match(first.command.lines[0], /F6F 4 vs A6M2 4/);
    assert.equal(first.command.lines[1], 'Hellcat 4 · 포착 | Zero 4 · 포착');
    assert.equal(first.command.lines[2], '추적 중: HELLCAT 1');
    assert.deepEqual(first.command.actions.map(a => a.label), ['직접 조종', '다음 기체', '재시작', '로비']);
    assert.deepEqual(first.command.actions.map(a => a.capability), [
      'control.takeover.followed',
      'camera.follow.cycle',
      'scenario.restart',
      'flow.returnToLobby',
    ]);

    // Unchanged observation returns null command.
    assert.equal(vm.step(24, obsKo).command, null);
    const checkpoint = first.checkpoint;

    const obsEnFinished = {
      ...obsKo,
      locale: 'en',
      hostileCount: 0,
      hostileCanFight: false,
      finished: true,
      liveCount: 1,
      followed: { callsign: 'HELLCAT 1', faction: 'friendly', aircraftId: 'f6f-hellcat', alive: true, canTakeControl: false },
    };
    const next = vm.step(48, obsEnFinished);
    assert.equal(next.command.lines[1], 'Hellcat still airborne');
    assert.equal(next.command.lines[2], 'Following HELLCAT 1');
    assert.deepEqual(next.command.actions.map(a => a.label), ['Take control', 'Next aircraft', 'Restart', 'Lobby']);
    assert.equal(next.command.actions[0].disabled, true);
    assert.equal(next.command.actions[1].disabled, true);

    vm.restore(checkpoint);
    assert.equal(vm.step(48, obsKo).command, null);
    assert.deepEqual(vm.step(72, obsEnFinished).command, next.command);
  } finally {
    vm.dispose();
  }
});

test('midway4v4Panel drives one unified foldable FlightUiPlanner card and dispatches Take control on click', async () => {
  const prevRo = globalThis.ResizeObserver;
  const prevDoc = globalThis.document;
  const prevLang = getLanguage();
  const storage = { setItem() {} };
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };

  try {
    setLanguage('ko', storage);
    const { doc, host } = createDomStub();
    globalThis.document = doc;
    const planner = new FlightUiPlanner(host);

    const descriptor = {
      ...manifest.scenario.uiController,
      url: 'https://pack.example/src/midway4v4Panel.js',
    };
    const module = await loadScenarioFlightUiController(descriptor, {
      fetchImpl: async url => {
        if (approvalUrls.has(url)) return new Response(behaviorApprovalsText, { status: 200 });
        if (url === descriptor.url) return new Response(panelSource, { status: 200 });
        return new Response('not found', { status: 404 });
      },
      createWorker: createNodeWorker,
    });
    const actionsInvoked = [];
    const controller = createScenarioFlightUiController(module, descriptor, {
      flightUi: planner,
      onCapabilityAction: cap => actionsInvoked.push(cap),
    });

    try {
      await controller.maybeStep(0, {
        locale: 'ko',
        friendlyCount: 4,
        hostileCount: 4,
        friendlySpotted: true,
        hostileSpotted: true,
        friendlyCanFight: true,
        hostileCanFight: true,
        finished: false,
        liveCount: 8,
        followed: { callsign: 'HELLCAT 1', canTakeControl: true },
      });

      assert.equal(planner.row.children.length, 1);
      const card = planner.row.children[0];
      assert.equal(card.children[0].textContent, 'Midway 4v4 Dogfight');
      const details = card.children[1].children[0].children[1];
      const buttons = details.children[1].children;
      assert.deepEqual(buttons.map(btn => btn.textContent), ['직접 조종', '다음 기체', '재시작', '로비']);
      assert.equal(buttons[0].classList.contains('is-primary'), true);

      buttons[0].click();
      buttons[1].click();
      assert.deepEqual(actionsInvoked, ['control.takeover.followed', 'camera.follow.cycle']);
    } finally {
      controller.dispose();
    }
  } finally {
    globalThis.ResizeObserver = prevRo;
    globalThis.document = prevDoc;
    setLanguage(prevLang, storage);
  }
});
