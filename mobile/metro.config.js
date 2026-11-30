// The call must be able to load its audio code even when the booking server is waking up.
// Produce the WebKit script from the same pinned ElevenLabs SDK used by the native app.
const fs = require('node:fs');
const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const sdk = path.join(path.dirname(require.resolve('@elevenlabs/client')), 'lib.iife.js');
const destination = path.join(__dirname, 'src/voice/browserSdk.generated.js');
const contents = 'module.exports = ' + JSON.stringify(fs.readFileSync(sdk, 'utf8')) + ';\n';
if (!fs.existsSync(destination) || fs.readFileSync(destination, 'utf8') !== contents) {
  fs.writeFileSync(destination, contents);
}
module.exports = getDefaultConfig(__dirname);
