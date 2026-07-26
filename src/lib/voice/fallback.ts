/**
 * Voice fallback chain state machine .
 *
 * Chain: Deepgram STT → Web Speech API → text-only.
 * TTS failure → captions stand alone, no error surfaced.
 * The text input is ALWAYS visible and functional regardless of voice state.
 */

export type SttProvider = "deepgram" | "webspeech" | "none";
export type TtsState = "available" | "unavailable";

export interface VoiceState {
  stt: SttProvider;
  tts: TtsState;
  micVisible: boolean;
  textInputAlwaysVisible: boolean;
}

/**
 * Determine the STT provider based on availability flags.
 * - Deepgram available → use Deepgram
 * - Deepgram unavailable + Web Speech available → use Web Speech
 * - Both unavailable → text-only (mic hidden)
 */
export function resolveSttProvider(
  deepgramAvailable: boolean,
  webSpeechAvailable: boolean,
): SttProvider {
  if (deepgramAvailable) return "deepgram";
  if (webSpeechAvailable) return "webspeech";
  return "none";
}

/**
 * Determine the full voice state.
 */
export function resolveVoiceState(
  deepgramSttAvailable: boolean,
  webSpeechAvailable: boolean,
  ttsAvailable: boolean,
): VoiceState {
  const stt = resolveSttProvider(deepgramSttAvailable, webSpeechAvailable);
  return {
    stt,
    tts: ttsAvailable ? "available" : "unavailable",
    micVisible: stt !== "none",
    textInputAlwaysVisible: true, // ALWAYS — D9 structural guarantee
  };
}

/**
 * TTS failure handling — captions stand alone, no error surfaced.
 * Returns the state to use when TTS fails mid-session.
 */
export function handleTtsFailure(state: VoiceState): VoiceState {
  return { ...state, tts: "unavailable" };
}

/**
 * STT failure handling — degrade down the chain.
 * Deepgram fail → try Web Speech → text-only.
 */
export function handleSttFailure(state: VoiceState, webSpeechAvailable: boolean): VoiceState {
  if (state.stt === "deepgram") {
    if (webSpeechAvailable) {
      return { ...state, stt: "webspeech", micVisible: true };
    }
    return { ...state, stt: "none", micVisible: false };
  }
  if (state.stt === "webspeech") {
    return { ...state, stt: "none", micVisible: false };
  }
  return state;
}
