import { describe, it, expect } from "vitest";
import {
  resolveSttProvider,
  resolveVoiceState,
  handleTtsFailure,
  handleSttFailure,
} from "@/lib/voice/fallback";

describe("voice fallback chain (D9)", () => {
  it("deepgram-ok → deepgram", () => {
    const state = resolveVoiceState(true, true, true);
    expect(state.stt).toBe("deepgram");
    expect(state.tts).toBe("available");
    expect(state.micVisible).toBe(true);
    expect(state.textInputAlwaysVisible).toBe(true);
  });

  it("token-fail + webspeech-available → webspeech", () => {
    const state = resolveVoiceState(false, true, true);
    expect(state.stt).toBe("webspeech");
    expect(state.micVisible).toBe(true);
    expect(state.textInputAlwaysVisible).toBe(true);
  });

  it("both fail → text-only (mic hidden)", () => {
    const state = resolveVoiceState(false, false, true);
    expect(state.stt).toBe("none");
    expect(state.micVisible).toBe(false);
    expect(state.textInputAlwaysVisible).toBe(true);
  });

  it("TTS fail → captions-only, no error state", () => {
    const state = resolveVoiceState(true, true, false);
    expect(state.tts).toBe("unavailable");
    expect(state.stt).toBe("deepgram"); // STT still works
    expect(state.micVisible).toBe(true);
    expect(state.textInputAlwaysVisible).toBe(true);
  });

  it("handleTtsFailure: TTS fails mid-session → captions stand alone", () => {
    const initial = resolveVoiceState(true, true, true);
    const after = handleTtsFailure(initial);
    expect(after.tts).toBe("unavailable");
    expect(after.stt).toBe("deepgram"); // STT unaffected
    expect(after.micVisible).toBe(true);
  });

  it("handleSttFailure: deepgram fails + webspeech available → webspeech", () => {
    const initial = resolveVoiceState(true, true, true);
    const after = handleSttFailure(initial, true);
    expect(after.stt).toBe("webspeech");
    expect(after.micVisible).toBe(true);
  });

  it("handleSttFailure: deepgram fails + webspeech unavailable → text-only", () => {
    const initial = resolveVoiceState(true, false, true);
    const after = handleSttFailure(initial, false);
    expect(after.stt).toBe("none");
    expect(after.micVisible).toBe(false);
  });

  it("handleSttFailure: webspeech fails → text-only", () => {
    const initial = resolveVoiceState(false, true, true);
    const after = handleSttFailure(initial, false);
    expect(after.stt).toBe("none");
    expect(after.micVisible).toBe(false);
  });

  it("resolveSttProvider: deepgram preferred over webspeech", () => {
    expect(resolveSttProvider(true, true)).toBe("deepgram");
    expect(resolveSttProvider(true, false)).toBe("deepgram");
    expect(resolveSttProvider(false, true)).toBe("webspeech");
    expect(resolveSttProvider(false, false)).toBe("none");
  });

  it("text input is ALWAYS visible regardless of voice state", () => {
    expect(resolveVoiceState(true, true, true).textInputAlwaysVisible).toBe(true);
    expect(resolveVoiceState(false, true, true).textInputAlwaysVisible).toBe(true);
    expect(resolveVoiceState(false, false, true).textInputAlwaysVisible).toBe(true);
    expect(resolveVoiceState(false, false, false).textInputAlwaysVisible).toBe(true);
  });
});
