/**
 * 8.4.1: the standard edition has no voice output of the chat surfaces (agent-voice.ts is J/A only, see scripts/edition.mjs): `ui.speak` is
 * refused there.
 */
export const agentSpeak: (text: string | null, say: (t: string) => void) => void = () => {
  throw new Error('denied');
};
