// Full server/browser smoke: actual Express routes, compiler, solver and Graphviz.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { spawn, spawnSync } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium } = require('playwright');

// The tools are released together, with the same version.
const { version } = require('../package.json');

const serverSource = path.resolve(__dirname, '..');
const output = path.join(serverSource, 'test-results', 'java-server');

async function executable(name) {
  for (const directory of (process.env.PATH || '').split(path.delimiter)) {
    if (!directory) continue;
    const file = path.join(directory, name);
    try {
      await fs.access(file, fs.constants.X_OK);
      if ((await fs.stat(file)).isFile()) return await fs.realpath(file);
    } catch {}
  }
  throw new Error(`Required executable is missing: ${name}`);
}

async function until(action, description, timeout = 60000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await action();
    if (result) return result;
    await delay(150);
  }
  throw new Error(`Timed out: ${description}`);
}

async function unusedPort() {
  const socket = net.createServer();
  await new Promise((resolve, reject) => socket.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  return port;
}

async function fixture() {
  assert.notEqual(process.platform, 'win32', 'This server smoke harness currently requires Linux or macOS');
  assert.ok(process.env.CLAFER_TOOLS, 'Set CLAFER_TOOLS to an installed Java Clafer tools directory');
  const bundle = path.resolve(process.env.CLAFER_TOOLS);
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'clafer-ide Java '));
  const app = path.join(work, 'Server');
  const commands = path.join(work, 'runtime commands');
  const attempts = path.join(work, 'legacy-attempts');
  await fs.mkdir(output, { recursive: true });
  await fs.cp(serverSource, app, { recursive: true, filter: file => {
    const relative = path.relative(serverSource, file).split(path.sep);
    return !relative.some(part => ['node_modules', '.git', 'uploads', 'test', 'test-results'].includes(part));
  } });
  await fs.mkdir(path.join(app, 'uploads'));
  await fs.symlink(path.join(serverSource, 'node_modules'), path.join(app, 'node_modules'), 'dir');
  await fs.mkdir(commands);
  for (const file of ['claferc', 'claferc.jar', 'clafersg', 'clafersg.jar']) {
    await fs.copyFile(path.join(bundle, file), path.join(commands, file));
    if (!file.endsWith('.jar')) await fs.chmod(path.join(commands, file), 0o755);
  }
  for (const name of ['java', 'dot', 'dirname', 'readlink', 'uname']) {
    await fs.symlink(await executable(name), path.join(commands, name));
  }
  const trap = path.join(commands, 'clafer');
  for (const name of ['clafer', 'claferIG']) {
    await fs.writeFile(path.join(commands, name), '#!/bin/sh\nprintf attempted >> "$CLAFER_SMOKE_ATTEMPTS"\nexit 86\n', { mode: 0o755 });
  }
  const env = { ...process.env, PATH: commands, CLAFER_SMOKE_ATTEMPTS: attempts,
    JAVA_TOOL_OPTIONS: `-Dclafer.executable="${trap}"` };
  delete env.JDK_JAVA_OPTIONS;
  delete env._JAVA_OPTIONS;
  // Prove the tripwire works before trusting the absence of fallback attempts.
  for (const name of ['clafer', 'claferIG']) {
    const probe = spawnSync(path.join(commands, name), [], { env });
    assert.equal(probe.status, 86);
    assert.match(await fs.readFile(attempts, 'utf8'), /attempted/);
    await fs.unlink(attempts);
  }
  const configFile = path.join(app, 'config.json');
  const config = JSON.parse(await fs.readFile(configFile, 'utf8'));
  assert.equal(config.compiler, 'claferc', 'The app must retain its Java compiler default');
  config.port = await unusedPort();
  await fs.writeFile(configFile, JSON.stringify(config));
  await fs.writeFile(path.join(app, 'Examples', 'SmokeBase.cfr'), 'abstract Base\n  child ?\n');
  const child = spawn(process.execPath, ['ClaferIDE.js'], { cwd: app, env, detached: true,
    stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  let spawnError;
  child.on('error', error => { spawnError = error; });
  child.stdout.on('data', chunk => { log += chunk; });
  child.stderr.on('data', chunk => { log += chunk; });
  const base = `http://127.0.0.1:${config.port}`;
  const request = async (route, data) => {
    const response = await fetch(base + route, data === undefined
      ? { signal: AbortSignal.timeout(10000) }
      : { method: 'POST', body: data instanceof FormData ? data : new URLSearchParams(data),
          signal: AbortSignal.timeout(10000) });
    assert.equal(response.status, 200, `${route}: ${await response.clone().text()}`);
    return response;
  };
  const noFallback = async () => {
    await assert.rejects(fs.access(attempts), { code: 'ENOENT' }, 'A retired compiler or claferIG executable was invoked');
  };
  const close = async () => {
    if (child.exitCode === null && child.signalCode === null) {
      try { process.kill(-child.pid, 'SIGTERM'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
      await Promise.race([new Promise(resolve => child.once('close', resolve)), delay(2000)]);
      try { process.kill(-child.pid, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
    }
    await fs.writeFile(path.join(output, 'server.log'), log);
    await fs.rm(work, { recursive: true, force: true });
  };
  try {
    await until(async () => {
      if (spawnError) throw spawnError;
      if (child.exitCode !== null) throw new Error(`Server exited before readiness:\n${log}`);
      try { return (await fetch(base + '/initdata', { signal: AbortSignal.timeout(1000) })).ok; }
      catch { return false; }
    }, 'server startup');
    return { app, base, request, noFallback, close };
  } catch (error) { await close(); throw error; }
}

async function compile(server, key, source, extra = {}) {
  const sent = await server.request('/upload', { windowKey: key, fileExt: '.cfr',
    exampleFlag: '2', claferText: source, ss: 'none', ...extra });
  assert.equal(await sent.text(), 'OK');
  return compiled(server, key);
}

async function compiled(server, key) {
  return until(async () => {
    const result = await (await server.request('/poll', { windowKey: key, command: 'ping' })).json();
    return result.compiled_formats ? result : null;
  }, 'compiler result');
}

function formats(result) {
  return Object.fromEntries(result.compiled_formats.map(format => [format.id, format]));
}

function successful(result) {
  assert.equal(result.message, 'Success', result.compiler_message);
  const data = formats(result);
  assert.deepEqual(Object.keys(data).sort(), ['alloy', 'clafer_source', 'core_explicit_clafer', 'graph',
    'html', 'json', 'rich_explicit_clafer']);
  for (const format of Object.values(data)) {
    assert.equal(format.message, 'OK', format.id);
    assert.ok(format.result.length, format.id);
  }
  assert.ok(JSON.parse(data.json.result).iModule);
  assert.match(data.core_explicit_clafer.result, /OPTIONS.*--core/);
  return data;
}

async function control(server, key, operation, extra = {}) {
  return (await server.request('/control', { windowKey: key, operation, backend: 'chocoIG',
    intHighScopeValue: '7', defaultScopeValue: '1', allScopesDelta: '1', ...extra })).text();
}

async function solverOutput(server, key, pattern) {
  let text = '';
  await until(async () => {
    const value = await (await server.request('/poll', { windowKey: key, command: 'ping' })).json();
    text += value.message || '';
    return pattern.test(text);
  }, `solver output matching ${pattern}`);
  return text;
}

test('ClaferIDE browser and HTTP workflows use the real Java tools', { timeout: 180000 }, async () => {
  const server = await fixture();
  let browser;
  let context;
  let page;
  try {
    const init = await (await server.request('/initdata')).json();
    assert.ok(init.versions.includes(`claferc v${version}.`), init.versions);
    assert.ok(init.versions.includes(`clafersg v${version}.`), init.versions);
    const first = successful(await compile(server, 'smoke-static', 'Feature\n  extra ?\n'));
    assert.match(first.alloy.result, /sig Feature/);
    const downloaded = await server.request('/saveformat?windowKey=smoke-static&fileid=alloy');
    assert.equal(await downloaded.text(), first.alloy.result);
    assert.match(downloaded.headers.get('content-disposition'), /attachment/);
    assert.match(await (await server.request('/modelgraph', { windowKey: 'smoke-static' })).text(), /<svg/);
    assert.equal(await control(server, 'smoke-static', 'run'), 'started');
    await solverOutput(server, 'smoke-static', /=== Instance 1 Begin ===/);
    const graph = await until(async () => {
      const result = await fetch(server.base + '/solutiongraph', { method: 'POST',
        body: new URLSearchParams({ windowKey: 'smoke-static' }), signal: AbortSignal.timeout(10000) });
      return result.status === 200 ? result.text() : null;
    }, 'solution graph');
    assert.match(graph, /<svg/);
    await control(server, 'smoke-static', 'chocoIG-next_instance');
    await solverOutput(server, 'smoke-static', /=== Instance 2 Begin ===/);
    await control(server, 'smoke-static', 'chocoIG-quit');

    successful(await compile(server, 'smoke-alloy', 'Feature\n  extra ?\nassert [ no Feature.extra ]\n', { ss: 'simple' }));
    assert.equal(await control(server, 'smoke-alloy', 'run', { backend: 'alloyIG' }), 'started');
    await solverOutput(server, 'smoke-alloy', /=== Instance 1 Begin ===/);
    await control(server, 'smoke-alloy', 'alloyIG-next_instance', { backend: 'alloyIG' });
    await solverOutput(server, 'smoke-alloy', /=== Instance 2 Begin ===/);
    const alloyGraph = await until(async () => {
      const response = await fetch(server.base + '/solutiongraph', { method: 'POST',
        body: new URLSearchParams({ windowKey: 'smoke-alloy' }), signal: AbortSignal.timeout(10000) });
      return response.ok ? response.text() : null;
    }, 'Alloy solution graph');
    assert.match(alloyGraph, /<svg/);
    await control(server, 'smoke-alloy', 'alloyIG-check', { backend: 'alloyIG', operation_arg1: '0' });
    assert.match(await solverOutput(server, 'smoke-alloy', /assertion\(s\) checked/), /1 with a counterexample/);
    await control(server, 'smoke-alloy', 'alloyIG-clafer_model', { backend: 'alloyIG' });
    await solverOutput(server, 'smoke-alloy', /Global scope\s*=\s*1/);
    await control(server, 'smoke-alloy', 'setDefaultScope', { backend: 'alloyIG', operation_arg1: '2' });
    await solverOutput(server, 'smoke-alloy', /Global scope set to 2/);
    successful(await compile(server, 'smoke-alloy', 'ReloadedFeature\n  optionalChild ?\n', { ss: 'simple' }));
    await control(server, 'smoke-alloy', 'alloyIG-reload', { backend: 'alloyIG' });
    await control(server, 'smoke-alloy', 'alloyIG-next_instance', { backend: 'alloyIG' });
    await solverOutput(server, 'smoke-alloy', /ReloadedFeature[\s\S]*--- Instance \d+ End ---/);
    await control(server, 'smoke-alloy', 'alloyIG-next_config', { backend: 'alloyIG' });
    await solverOutput(server, 'smoke-alloy', /=== Instance \d+ Begin ===[\s\S]*ReloadedFeature/);
    await control(server, 'smoke-alloy', 'alloyIG-quit', { backend: 'alloyIG' });

    // Alloy cannot express decimals and reals: only its own output fails, and Z3 solves the model
    const numeric = await compile(server, 'smoke-z3', 'x -> decimal = 1.5\ny -> real\n[ y * 2 = x.dref ]\n');
    assert.equal(numeric.message, 'Success', numeric.compiler_message);
    assert.match(numeric.compiler_message, /The alloy output is not available:[\s\S]*does not support/);
    const numericFormats = formats(numeric);
    assert.equal(numericFormats.alloy.message, 'compile_error');
    for (const id of ['html', 'json', 'rich_explicit_clafer', 'core_explicit_clafer'])
      assert.equal(numericFormats[id].message, 'OK', id);
    assert.equal(await control(server, 'smoke-z3', 'run', { backend: 'z3IG' }), 'started');
    assert.match(await solverOutput(server, 'smoke-z3', /--- Instance 1 End ---/), /y -> 0\.75\n/);
    await control(server, 'smoke-z3', 'setDefaultScope', { backend: 'z3IG', operation_arg1: '2' });
    await solverOutput(server, 'smoke-z3', /Global scope = 2/);
    await control(server, 'smoke-z3', 'z3IG-quit', { backend: 'z3IG' });

    const imported = successful(await compile(server, 'smoke-imports',
      '//# OPTIONS --import=Examples/SmokeBase.cfr\nItem : Base\n[ some Item.child ]\n'));
    assert.match(imported.rich_explicit_clafer.result, /Base/);
    assert.match(imported.core_explicit_clafer.result, /child/);
    const multipart = new FormData();
    for (const [key, value] of Object.entries({ windowKey: 'smoke-upload', fileExt: '.cfr',
      exampleFlag: '0', ss: 'none' })) multipart.set(key, value);
    multipart.set('claferFile', new Blob(['Uploaded\n']), 'model with spaces.cfr');
    assert.equal(await (await server.request('/upload', multipart)).text(), 'OK');
    assert.match(successful(await compiled(server, 'smoke-upload')).alloy.result, /sig Uploaded/);

    const failed = await compile(server, 'smoke-static', 'Feature : Missing\n');
    assert.match(failed.compiler_message, /Missing/);
    const errors = formats(failed);
    assert.match(errors.html.result, /class="error"/);
    for (const format of Object.values(errors).filter(value => value.id !== 'html')) {
      assert.equal(format.message, 'compile_error', format.id);
      assert.equal(format.result, '', `Stale output: ${format.id}`);
    }
    assert.equal(await (await server.request('/saveformat?windowKey=smoke-static&fileid=alloy')).text(), '');
    const staleGraph = await fetch(server.base + '/modelgraph', { method: 'POST',
      body: new URLSearchParams({ windowKey: 'smoke-static' }), signal: AbortSignal.timeout(10000) });
    assert.equal(staleGraph.status, 409, 'A failed compilation must not serve the old model graph');
    assert.equal(await (await server.request('/saveformat?windowKey=smoke-imports&fileid=alloy')).text(), imported.alloy.result);
    assert.match(successful(await compile(server, 'smoke-static', 'Recovered\n')).alloy.result, /sig Recovered/);

    const temporal = await compile(server, 'smoke-temporal',
      '//# OPTIONS --tl=3\nA ?\n[ initially no A ]\n[ X some A ]\n');
    successful(temporal);
    assert.equal(temporal.temporal, true);
    await control(server, 'smoke-temporal', 'run', { intHighScopeValue: '127' });
    // Choco-solver's integer bound is not passed to Alloy, which would solve the trace with 8-bit integers
    let temporalArgs = '';
    const temporalOutput = await until(async () => {
      const value = await (await server.request('/poll', { windowKey: 'smoke-temporal', command: 'ping' })).json();
      temporalArgs += value.ig_args || '';
      return /=== Trace 1 Begin ===/.test(value.message || '') ? value : null;
    }, 'temporal trace');
    assert.ok(temporalOutput);
    assert.match(temporalArgs, /clafersg/);
    assert.doesNotMatch(temporalArgs, /--maxint/);
    await control(server, 'smoke-temporal', 'chocoIG-quit');
    successful(await compile(server, 'smoke-alloy-temporal',
      '//# OPTIONS --tl=3\nA ?\n[ initially no A ]\n[ X some A ]\n'));
    await control(server, 'smoke-alloy-temporal', 'run', { backend: 'alloyIG' });
    await solverOutput(server, 'smoke-alloy-temporal', /=== Trace 1 Begin ===/);
    await control(server, 'smoke-alloy-temporal', 'alloyIG-trace_length', { backend: 'alloyIG', operation_arg1: '2' });
    await solverOutput(server, 'smoke-alloy-temporal', /maximum trace length is 2/);
    await control(server, 'smoke-alloy-temporal', 'alloyIG-next_instance', { backend: 'alloyIG' });
    await solverOutput(server, 'smoke-alloy-temporal', /--- Trace \d+ End ---/);
    await control(server, 'smoke-alloy-temporal', 'alloyIG-fork', { backend: 'alloyIG', operation_arg1: '1' });
    await solverOutput(server, 'smoke-alloy-temporal', /=== Trace|No other trace/);
    await control(server, 'smoke-alloy-temporal', 'alloyIG-next_config', { backend: 'alloyIG' });
    await solverOutput(server, 'smoke-alloy-temporal', /=== Trace|No solution has another configuration/);
    await control(server, 'smoke-alloy-temporal', 'alloyIG-quit', { backend: 'alloyIG' });

    await server.noFallback();

    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await context.tracing.start({ screenshots: true, snapshots: true });
    page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.goto(server.base);
    await page.locator('#help .window-closeButton').click();
    await page.locator('#submitText').waitFor({ state: 'visible' });
    await page.waitForFunction(() => document.querySelector('#formats option[value="alloy"]'));
    await page.evaluate(() => ace.edit('clafer_editor').setValue('BrowserModel\n', -1));
    await page.locator('#submitText').click();
    await page.waitForFunction(() => document.querySelector('#alloy_format')?.value.includes('sig BrowserModel'));
    await page.locator('#RunStop').click();
    await page.waitForFunction(() => ace.edit('console_editor').getValue().includes('=== Instance 1 Begin ==='));
    await page.locator('#chocoIG-quit').click();
    await page.waitForFunction(() => document.querySelector('#RunStop').value === 'Run');
    await page.evaluate(() => ace.edit('clafer_editor').setValue('BrowserModel : Missing\n', -1));
    await page.locator('#submitText').click();
    await page.waitForFunction(() => ace.edit('console_editor').getValue().includes('Missing'));
    assert.equal(await page.locator('#alloy_format').inputValue(), '');
    assert.equal(await page.locator('#RunStop').isDisabled(), true);
    await page.evaluate(() => ace.edit('clafer_editor').setValue('BrowserRecovered\n', -1));
    await page.locator('#submitText').click();
    await page.waitForFunction(() => document.querySelector('#alloy_format')?.value.includes('sig BrowserRecovered'));
    assert.equal(await page.locator('#RunStop').isEnabled(), true);
    await page.locator('#backend').selectOption('alloyIG');
    await page.evaluate(() => ace.edit('console_editor').setValue(''));
    await page.locator('#RunStop').click();
    await page.waitForFunction(() => ace.edit('console_editor').getValue().includes('=== Instance 1 Begin ==='));
    assert.match(await page.locator('#backend option:checked').innerText(), /clafersg.*Alloy/);
    assert.equal(await page.locator('#alloyIG-fork').isDisabled(), true);
    assert.equal(await page.locator('#alloyIG-trace_length').isDisabled(), true);
    // another configuration of a static model can take Alloy very long to rule out
    assert.equal(await page.locator('#alloyIG-next_config').isDisabled(), true);
    assert.equal(await page.locator('#alloyIG-clafer_model').isDisabled(), false);
    await page.locator('#alloyIG-quit').click();
    await page.waitForFunction(() => document.querySelector('#RunStop').value === 'Run');
    assert.deepEqual(pageErrors, []);
    await page.screenshot({ path: path.join(output, 'browser.png'), fullPage: true });
    await server.noFallback();
  } catch (error) {
    if (page) await page.screenshot({ path: path.join(output, 'failure.png'), fullPage: true }).catch(() => {});
    throw error;
  } finally {
    if (context) await context.tracing.stop({ path: path.join(output, 'browser-trace.zip') });
    if (browser) await browser.close();
    await server.noFallback().finally(() => server.close());
  }
});
