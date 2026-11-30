const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

test('native microphone keeps the audio clock through mute, resumes, and stops on background', async () => {
  const handlers = {};
  const messages = [];
  let controls, ws, background, cleanup;
  let now = 1000;
  const take = (name, fn) => { handlers[name] = fn; return { remove() { delete handlers[name]; } }; };
  const audio = { addListener: take, start: async () => {}, stop: async () => {} };
  const modules = {
    react: { useRef: current => ({ current }), useState: value => [value, () => {}],
      useEffect: effect => { cleanup = effect(); } },
    'react/jsx-runtime': {}, 'react-native': { AppState:{ addEventListener: (_, fn) => { background = fn; return { remove() {} }; } } },
    expo: { requireOptionalNativeModule: () => audio }, 'expo-speech': {},
    './screeningConversation': {}, '../tools/app': {}, '../i18n': {}, './turns': { normalized: text => text.trim() },
    './detectLang': {}, './bookingPlayback': {}, '../theme': {}, '../ui/kit': {},
  };
  const source = readFileSync(path.join(__dirname, '../src/voice/NativeVoiceCall.tsx'), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions:{ module:ts.ModuleKind.CommonJS, jsx:ts.JsxEmit.ReactJSX, target:ts.ScriptTarget.ES2022 } }).outputText;
  const exported = {};
  class Socket {
    constructor() { this.readyState = 1; this.sent = []; ws = this; }
    send(s) { this.sent.push(JSON.parse(s)); }
    close() { this.readyState = 3; }
  }
  vm.runInNewContext(code, { exports:exported, require:id => { assert.ok(id in modules, id); return modules[id]; }, WebSocket:Socket,
    Date:{ now: () => now }, console:{ info() {}, warn() {} }, clearTimeout, setTimeout });
  const noop = () => {};
  exported.NativeVoiceCall({ showButton:false, call:{ lang:'ar', agentId:'test', guidance:'', autoStart:true,
    register:c => { controls = c; }, starting:noop, connected:noop, speaking:noop, ended:noop, allowReply:() => false,
    message:(who, text) => messages.push({ who, text }), failed:() => assert.fail('unexpected disconnect') } });
  const event = body => ws.onmessage({ data:JSON.stringify(body) });
  await event({ type:'conversation_initiation_metadata', conversation_initiation_metadata_event:{conversation_id:'test', agent_output_audio_format:'pcm_16000'} });
  const samples = bytes => handlers.samples({ id:'1', data:Buffer.from(bytes).toString('base64'), rms:0.04 });
  try {
    samples([14,15]); assert.equal(ws.sent.at(-1).user_audio_chunk, 'Dg8=');
    controls.mute(true);
    for (const count of [2,4,6,4]) {
      samples(Array(count).fill(155));
      assert.deepEqual(Buffer.from(ws.sent.at(-1).user_audio_chunk, 'base64'), Buffer.alloc(count));
    }
    controls.mute(false); samples([14,15]); assert.equal(ws.sent.at(-1).user_audio_chunk, 'AAA=');
    now += 201; samples([14,15]); assert.equal(ws.sent.at(-1).user_audio_chunk, 'Dg8=');
    const transcript = { type:'user_transcript', user_transcription_event:{ event_id:3, user_transcript:'يا رفيدة' } };
    await event(transcript); await event(transcript);
    assert.deepEqual(messages, [{ who:'u', text:'يا رفيدة' }]);
    background('background'); assert.equal(ws.readyState, 3);
    const count = ws.sent.length; samples([18,19]); assert.equal(ws.sent.length, count);
  } finally { cleanup(); }
});
