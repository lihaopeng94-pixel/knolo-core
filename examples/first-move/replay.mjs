import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const cards = [
  ['arrival', 'late party'], ['order', 'empty destination'],
  ['permission', 'move permission'], ['count', 'guest count'],
];
const box = 'box/bin/knolo-box.mjs';
const cli = 'cli/bin/knolo.mjs';
const mcp = 'mcp/bin/knolo-mcp.mjs';
const read = path => fs.readFileSync(path, 'utf8');
const digest = path => createHash('sha256').update(fs.readFileSync(path)).digest('hex');
const write = (path, value) => fs.writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
const copy = (from, to) => fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
const nonempty = value => typeof value === 'string' && value.trim().length > 0;
let work, options, step = 'Check arguments';

function file(base, path) {
  const target = resolve(base, path);
  assert(target.startsWith(base + sep));
  let current = base;
  for (const part of target.slice(base.length + 1).split(sep)) {
    current = join(current, part);
    assert(!fs.lstatSync(current).isSymbolicLink());
  }
  assert(fs.statSync(target).isFile());
  return target;
}

function directory(name) {
  const path = join(work, name);
  fs.mkdirSync(path, { mode: 0o700 });
  return path;
}

const entry = name => file(root, join('node_modules', '@knolo', name));
function run(name, ...args) {
  const result = spawnSync(process.execPath, [entry(name), ...args], {
    ...options, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 16 * 1024 * 1024,
  });
  assert(!result.error && result.status === 0);
  return result.stdout;
}

function publicJSON(text, bundle = false) {
  return JSON.parse(text, (key, value) => {
    if (bundle) assert(key !== 'recordDigest');
    if (typeof value === 'string') {
      assert(!isAbsolute(value) && !value.startsWith('file://'));
      assert(!value.includes(work) && !value.includes(root));
    }
    return value;
  });
}

function check(base, hits) {
  step = 'Check image and pin';
  const proof = name => file(base, join('proof', name));
  const pack = proof('files.v5');
  const pin = publicJSON(read(proof('pin.json')));
  assert.deepEqual(Object.keys(pin).sort(), ['sha256', 'stateRoot']);
  assert(nonempty(pin.stateRoot));
  assert.equal(pin.sha256, digest(pack));
  function matchPack(value) {
    assert.equal(value.byteSha256, pin.sha256);
    assert.equal(value.stateRoot, pin.stateRoot);
  }
  return cards.map(([name, query]) => {
    step = `${name} receipt check`;
    const path = proof(`${name}.json`);
    const bundle = publicJSON(read(path), true);
    assert.deepStrictEqual(bundle.redacted, { caller: true });
    assert(!Object.hasOwn(bundle, 'caller'));
    assert(!Object.hasOwn(bundle.receipt, 'caller'));
    (function checkCaller(node) {
      if (node === null || typeof node !== 'object') return;
      for (const [key, value] of Object.entries(node)) {
        if (key === 'caller') assert(node === bundle.redacted && value === true);
        else checkCaller(value);
      }
    })(bundle);
    matchPack(bundle.pack);
    const receipt = bundle.receipt;
    assert(nonempty(receipt.receiptId));
    assert.equal(receipt.query, query);
    assert(Array.isArray(receipt.returned) && receipt.returned.length > 0);
    assert(receipt.returned.every(item => nonempty(item.objectId)));
    if (hits) {
      const hit = hits.get(name);
      assert.equal(receipt.receiptId, hit.receiptId);
      assert(receipt.returned.some(item => item.objectId === hit.objectId));
    }
    const official = action => publicJSON(run(cli, 'receipt', action, path, '--pack', pack));
    step = `${name} official verify`;
    const verify = official('verify');
    assert.equal(verify.ok, true);
    assert.equal(verify.receiptId, receipt.receiptId);
    assert.equal(verify.redactedCaller, true);
    assert.equal(verify.integrity, 'record-and-replay');
    assert.equal(verify.decision, 'allow');
    matchPack(verify);
    step = `${name} official cite`;
    const cite = official('cite');
    assert.equal(cite.version, 'knolo-verified-answer-v1');
    assert.equal(cite.bundleSha256, `sha256-${digest(path)}`);
    matchPack(cite.pack);
    return { name, verify, cite };
  });
}

async function search(config, pin, files) {
  const child = spawn(process.execPath, [entry(mcp), '--config', config], {
    ...options, stdio: ['pipe', 'pipe', 'ignore'],
  });
  const closed = once(child, 'close').catch(() => []);
  child.stdin.on('error', () => child.kill());
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]();
  let sequence = 0;
  const send = (method, params, id) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  async function request(method, params) {
    const id = ++sequence;
    send(method, params, id);
    for (;;) {
      const line = await lines.next();
      assert(!line.done);
      const message = JSON.parse(line.value);
      assert.equal(message.jsonrpc, '2.0');
      if (!Object.hasOwn(message, 'id') && nonempty(message.method)) continue;
      assert.equal(message.id, id);
      assert(!message.error && message.result && !message.result.isError);
      return message.result;
    }
  }
  const hits = new Map();
  try {
    await request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'first-move', version: '1' } });
    send('notifications/initialized', {});
    for (const [name, query] of cards) {
      step = `${name} first result check`;
      const result = await request('tools/call', { name: 'knolo_search', arguments: { query, limit: 2 } });
      const data = result.structuredContent;
      assert(Array.isArray(data.hits) && Array.isArray(data.receipts));
      const hit = data.hits[0];
      assert.equal(hit.imageId, 'files');
      assert.equal(hit.stateRoot, pin.stateRoot);
      assert(nonempty(hit.objectId) && nonempty(hit.receiptId));
      const [source, locator, blank, ...body] = hit.excerpt.split(/\r?\n/);
      assert.equal(source, `source: files/${name}.md`);
      assert(/^locator: .+/.test(locator) && blank === '');
      const normalize = text => text.trim().replace(/\s+/g, ' ');
      const card = normalize(read(file(files, `${name}.md`)));
      const shown = normalize(body.join('\n')).replace(/(?:…|\.\.\.)$/, '').trimEnd();
      assert(card.startsWith(shown) && shown.toLowerCase().includes(query));
      hits.set(name, hit);
    }
    return hits;
  } finally {
    child.stdin.end();
    const stop = setTimeout(() => child.kill('SIGTERM'), 1500);
    const [code, signal] = await closed;
    clearTimeout(stop);
    assert(code === 0 || (child.killed && signal === 'SIGTERM'));
  }
}

async function build() {
  step = 'Copy four rule cards';
  const files = directory('files');
  for (const [name] of cards) copy(file(root, `cards/${name}.md`), join(files, `${name}.md`));
  const output = join(work, 'output');
  const exported = join(work, 'export');
  const config = join(work, 'box.json');
  write(config, {
    output, grokHome: directory('grok'), agents: ['box'], agentId: 'box', autoRebuild: false,
    scopes: { files: { roots: [files] }, skills: { roots: [] }, memory: { roots: [] }, transcripts: { roots: [] } },
  });
  step = 'Build image';
  run(box, 'build', '--config', config);
  step = 'Export and compare image';
  run(box, 'export', '--config', config, '--scope', 'files', '--license', 'Apache-2.0', '--out', exported);
  const shared = file(work, join(output, 'knolo-mcp-shared.json'));
  const settings = JSON.parse(read(shared));
  assert(Array.isArray(settings.mounts) && settings.mounts.length === 1);
  const mount = settings.mounts[0];
  assert.equal(mount.id, 'files');
  const original = file(work, resolve(output, mount.path));
  file(work, resolve(output, mount.policyPath ?? settings.policyPath));
  const pin = { sha256: mount.sha256, stateRoot: mount.stateRoot };
  assert(nonempty(pin.stateRoot) && digest(original) === pin.sha256);
  const images = fs.readdirSync(exported, { recursive: true }).filter(path => path.split(sep).at(-1) === 'files.v5');
  assert.equal(images.length, 1);
  const image = file(work, join(exported, images[0]));
  assert(fs.readFileSync(original).equals(fs.readFileSync(image)));
  step = 'Start local MCP';
  const hits = await search(shared, pin, files);
  const proof = directory('proof');
  copy(image, join(proof, 'files.v5'));
  write(join(proof, 'pin.json'), pin);
  for (const [name, hit] of hits) {
    step = `${name} redacted receipt export`;
    run(cli, 'receipt', 'export', hit.receiptId, '--config', shared, '--redact', '--out', join(proof, `${name}.json`));
  }
  return hits;
}

try {
  const args = process.argv.slice(2);
  const checkOnly = args.length === 1 && args[0] === '--check';
  assert(checkOnly || args.length === 0);
  step = 'Create isolated workspace';
  work = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'first-move-')));
  const home = directory('home');
  options = { cwd: work, env: { HOME: home, USERPROFILE: home }, timeout: 60000, killSignal: 'SIGKILL' };
  const results = checkOnly ? check(root) : check(work, await build());
  for (const result of results) console.log(JSON.stringify(result));
  console.error('Shared receipts retain query text. These checks verify retrieval evidence only. Confirm local seat availability and consent separately.');
  console.error(checkOnly ? `Bundled proof verified. Temporary workspace: ${work}` : `New proof directory: ${join(work, 'proof')}`);
} catch {
  console.error(`Verification failed at step: ${step}.`);
  if (work) console.error(`Temporary workspace retained: ${work}`);
  process.exitCode = 1;
}
