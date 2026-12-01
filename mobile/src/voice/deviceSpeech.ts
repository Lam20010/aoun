// The phone's own text-to-speech. In the browser it stays silent: the browser voice is a stranger's
// voice, and on iPhone it takes over the audio so Rufaida's call voice goes quiet afterwards.
import { Platform } from 'react-native';
import * as ExpoSpeech from 'expo-speech';

const web = Platform.OS === 'web';
export const speak: typeof ExpoSpeech.speak = (text, options) => { if (!web) ExpoSpeech.speak(text, options); };
export const stop: typeof ExpoSpeech.stop = async () => { if (!web) await ExpoSpeech.stop(); };
