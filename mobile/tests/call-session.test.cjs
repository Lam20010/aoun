// Run with node --test tests/call-session.test.cjs from mobile/.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const source = readFileSync(join(__dirname, '../src/api.ts'), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});

function fixture(respond) {
  const stored = { token: 'old', writes: 0 };
  const modules = {
    'expo-secure-store': {
      getItemAsync: async () => stored.token,
      setItemAsync: async (_, value) => { stored.token = value; stored.writes++; },
    },
    './config': { API_BASE: 'https://aoun.test' },
    './store': { useApp: { getState: () => ({ voice: 'f', lang: 'ar', set() {} }) } },
  };
  const apiExports = {};
  const fetch = async (url, init) => {
    const [status, result] = await respond(new URL(url).pathname, JSON.parse(init.body ?? '{}'), init.headers);
    return { ok: status >= 200 && status < 300, status, json: async () => result };
  };
  vm.runInNewContext(outputText, { exports: apiExports, require: key => modules[key], fetch });
  return { api: apiExports.api, stored };
}

test('a call opened directly renews a rejected saved session and uses the new patient in its body', async () => {
  const attempts = [];
  const { api, stored } = fixture((path, body) => {
    if (path === '/patient/demo') return [200, { token: 'new' }];
    assert.equal(path, '/demo/start');
    assert.equal(body.voice, 'f');
    assert.equal(body.lang, 'ar');
    attempts.push(body.p);
    return body.p === 'new' ? [200, { k: 'call' }] : [401, { detail: 'unauthorized' }];
  });
  assert.equal((await api.start('f', 'ar')).k, 'call');
  assert.deepEqual(attempts, ['old', 'new']);
  assert.deepEqual(stored, { token: 'new', writes: 1 });
});

test('a late rejection from another screen reuses the newly established session', async () => {
  let rejectOld;
  const oldPending = new Promise(resolve => { rejectOld = resolve; });
  let started;
  const oldSent = new Promise(resolve => { started = resolve; });
  const { api, stored } = fixture((path, body, headers) => {
    if (path === '/patient/demo') return [200, { token: 'new' }];
    if (path === '/patient/me') {
      if (headers.authorization === 'Bearer old') { started(); return oldPending; }
      assert.equal(headers.authorization, 'Bearer new');
      return [200, { ready: true }];
    }
    return body.p === 'old' ? [401, {}] : [200, { k: 'call' }];
  });
  const profile = api.me();
  await oldSent;
  await api.start('f', 'ar');
  rejectOld([401, {}]);
  assert.equal((await profile).ready, true);
  assert.equal(stored.writes, 1);
});

test('a second 401 stops the retry, and a closed invitation is never replaced with a demo call', async () => {
  let attempts = 0;
  const { api, stored } = fixture((path) => {
    if (path === '/patient/demo') return [200, { token: 'new' }];
    if (path === '/v2/patient/call-invitations/expired/answer') return [409, { detail: 'invitation_closed' }];
    attempts++;
    return [401, {}];
  });
  await assert.rejects(api.start('f', 'ar'), e => e.status === 401);
  await assert.rejects(api.start('f', 'ar', 'expired'), e => e.status === 409);
  assert.equal(attempts, 2);
  assert.equal(stored.writes, 1);
});
