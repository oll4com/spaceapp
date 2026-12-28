import { describe, expect, it } from "vitest";
import {
  getAllLiveAudioProviders,
  getLiveAudioProvider,
  getModelsForProvider,
  getVoicesForModel,
  getVoicesForProvider,
  inferProviderFromModel,
  fishModelParts,
  validateLiveAudioConfig,
  voiceRealtimeSessionRequestSchema,
  voiceRealtimeSessionResponseSchema,
  voiceTranscriptionModelSchema
} from "../src/index.js";

describe("Live Audio Registry and Schemas", () => {
  it("registers all required providers with correct metadata", () => {
    const providers = getAllLiveAudioProviders();
    expect(providers.map((p) => p.id)).toEqual(["openai", "google", "amazon", "local", "fish", "livekit", "cartesia", "murf", "assemblyai", "deepgram", "vercel"]);

    const openai = getLiveAudioProvider("openai");
    expect(openai.displayName).toBe("OpenAI");
    expect(openai.transport).toBe("webrtc");
    expect(openai.supportsWebRtc).toBe(true);
    expect(openai.defaultModel).toBe("gpt-live-1.1");
    expect(openai.defaultVoice).toBe("gleam");

    const google = getLiveAudioProvider("google");
    expect(google.displayName).toBe("Google Gemini");
    expect(google.transport).toBe("websocket");
    expect(google.supportsWebRtc).toBe(false);
    expect(google.supportsWebSocket).toBe(true);
    expect(google.defaultModel).toBe("gemini-4-live");
    expect(google.defaultVoice).toBe("Aoede");

    const amazon = getLiveAudioProvider("amazon");
    expect(amazon.displayName).toBe("Amazon Nova");
    expect(amazon.transport).toBe("websocket");
    expect(amazon.supportsWebRtc).toBe(false);
    expect(amazon.supportsWebSocket).toBe(true);
    expect(amazon.defaultModel).toBe("amazon.nova-2-5-sonic");
    expect(amazon.defaultVoice).toBe("en-US-Jenny");

    const local = getLiveAudioProvider("local");
    expect(local.displayName).toContain("Local PC");
    expect(local.defaultModel).toBe("local-qwen3-greek");

    const vercel = getLiveAudioProvider("vercel");
    expect(vercel.displayName).toBe("Vercel AI Gateway");
    expect(vercel.transport).toBe("websocket");
    expect(vercel.supportsWebRtc).toBe(false);
    expect(vercel.supportsWebSocket).toBe(true);
    expect(vercel.defaultModel).toBe("openai/gpt-live-1.1");
    expect(vercel.defaultVoice).toBe("gleam");

    const fish = getLiveAudioProvider("fish");
    expect(fish.defaultModel).toBe("s3-pro");
    expect(fish.voices.map((v) => v.id)).toContain(fish.defaultVoice);
    expect(fish.models).toHaveLength(12);
    expect(fishModelParts("s3-pro")).toEqual({ tts: "s3-pro", asr: "transcribe-stream-2" });
    expect(fishModelParts("drama-3+transcribe-stream-1")).toEqual({ tts: "drama-3", asr: "transcribe-stream-1" });
    for (const bad of ["s3", "drama-3+transcribe-1", "s1+transcribe-stream-1+x", "", null]) expect(fishModelParts(bad)).toBeNull();
    for (const model of fish.models) expect(inferProviderFromModel(model.id)).toBe("fish");

    for (const id of ["livekit", "cartesia", "murf", "assemblyai", "deepgram"] as const) {
      const grant = getLiveAudioProvider(id);
      expect(grant.supportsTools).toBe(true);
      expect(inferProviderFromModel(grant.defaultModel)).toBe(id);
      for (const model of grant.models) expect(grant.voices.map((v) => v.id)).toContain(model.defaultVoice);
      expect(validateLiveAudioConfig({ provider: id, model: grant.defaultModel }).valid).toBe(true);
    }
  });

  it("lists verified model IDs for each provider", () => {
    const openaiModels = getModelsForProvider("openai").map((m) => m.id);
    expect(openaiModels).toContain("gpt-live-1");
    expect(openaiModels).toContain("gpt-live-1.1");
    expect(openaiModels).toContain("gpt-realtime-2.1-mini");
    expect(openaiModels).not.toContain("gpt-4o-realtime-preview");
    expect(openaiModels).toContain("gpt-realtime-2.1");

    const googleModels = getModelsForProvider("google").map((m) => m.id);
    expect(googleModels).toContain("gemini-3.8-live");
    expect(googleModels).toContain("gemini-4-live");
    expect(googleModels).toContain("gemini-3.8-live-extended-thinking");
    expect(googleModels).toContain("gemini-3.1-flash-live-preview");
    expect(googleModels).toContain("gemini-2.5-flash-native-audio-latest");
    expect(googleModels).not.toContain("gemini-2.0-flash-exp");

    const amazonModels = getModelsForProvider("amazon").map((m) => m.id);
    expect(amazonModels).toContain("amazon.nova-2-sonic-v1:0");
    expect(amazonModels).not.toContain("amazon.nova-sonic-v1:0");
    expect(amazonModels).toContain("amazon.nova-2-5-sonic");

    const localModels = getModelsForProvider("local").map((m) => m.id);
    expect(localModels).toContain("local-qwen3-greek");

    // SenseVoice is an offline transcriber: it hears and writes, it never speaks.
    const senseVoice = getModelsForProvider("local").find((m) => m.id === "local-sensevoice-small");
    expect(senseVoice).toMatchObject({ providerId: "local", nativeAudio: true, badge: "Offline", capabilities: { speechToText: true, bidirectionalAudio: false, speechToSpeech: false } });
    expect(voiceTranscriptionModelSchema.parse("local-sensevoice-small")).toBe("local-sensevoice-small");
    expect(inferProviderFromModel("local-sensevoice-small")).toBe("local");
    expect(validateLiveAudioConfig({ provider: "local", model: "local-sensevoice-small" }).valid).toBe(true);

    const vercelModels = getModelsForProvider("vercel").map((m) => m.id);
    expect(vercelModels).toContain("openai/gpt-live-1");
    expect(vercelModels).toContain("openai/gpt-realtime-2.1");
    expect(vercelModels).toContain("openai/gpt-realtime-mini");
  });

  it("lists distinct voices per provider", () => {
    const openaiVoices = getVoicesForProvider("openai").map((v) => v.id);
    expect(openaiVoices).toContain("gleam");
    expect(openaiVoices).toContain("alloy");

    const googleVoices = getVoicesForProvider("google").map((v) => v.id);
    expect(googleVoices).toContain("Aoede");
    expect(googleVoices).toContain("Puck");
    expect(googleVoices).toContain("Charon");

    const amazonVoices = getVoicesForProvider("amazon").map((v) => v.id);
    expect(amazonVoices).toContain("en-US-Jenny");
    expect(amazonVoices).toContain("Matthew");
    expect(amazonVoices).toContain("Ruth");

    const vercelVoices = getVoicesForProvider("vercel").map((v) => v.id);
    expect(vercelVoices).toContain("gleam");
    expect(vercelVoices).toContain("alloy");
    expect(vercelVoices).toContain("marin");
  });

  it("lists only the voices a grant model speaks, each with its default", () => {
    expect(getVoicesForModel("livekit", "livekit/cartesia-sonic-3").map((v) => v.label)).toEqual(["Sonic voice 1", "Sonic voice 2", "Sonic voice 3", "Sonic voice 4"]);
    expect(getVoicesForModel("livekit", "livekit/inworld-tts-1").map((v) => v.id)).toEqual(["Ashley", "Olivia", "Dennis", "Alex"]);
    for (const provider of getAllLiveAudioProviders()) for (const model of provider.models) {
      // A model that talks lists its own default voice; one that only transcribes lists none.
      expect(getVoicesForModel(provider.id, model.id).some((v) => v.id === model.defaultVoice)).toBe(model.capabilities.speechToSpeech);
    }
    expect(getVoicesForModel("openai", "gpt-live-1")).toBe(getVoicesForProvider("openai"));
    expect(getVoicesForModel("openai", "gpt-realtime-2.1").map((v) => v.id)).not.toContain("gleam");
  });

  it("infers provider from model ID accurately", () => {
    expect(inferProviderFromModel("gpt-live-1")).toBe("openai");
    expect(inferProviderFromModel("gemini-3.8-live")).toBe("google");
    expect(inferProviderFromModel("gemini-3.8-live-extended-thinking")).toBe("google");
    expect(inferProviderFromModel("gemini-3.1-flash-live-preview")).toBe("google");
    expect(inferProviderFromModel("gemini-2.5-flash-native-audio-latest")).toBe("google");
    expect(inferProviderFromModel("gemini-2.0-flash-exp")).toBe("google");
    expect(inferProviderFromModel("amazon.nova-2-sonic-v1:0")).toBe("amazon");
    expect(inferProviderFromModel("amazon.nova-sonic-v1:0")).toBe("amazon");
    expect(inferProviderFromModel("local-qwen3-greek")).toBe("local");
    expect(inferProviderFromModel("openai/gpt-live-1")).toBe("vercel");
    expect(inferProviderFromModel("gpt-live-1 (Vercel)")).toBe("vercel");
    expect(inferProviderFromModel("unknown-model")).toBe("openai");
  });

  it("validates provider capabilities and catches mismatches", () => {
    const validGoogle = validateLiveAudioConfig({
      provider: "google",
      model: "gemini-2.5-flash-native-audio-latest",
      voice: "Aoede"
    });
    expect(validGoogle.valid).toBe(true);
    expect(validGoogle.normalizedConfig.provider).toBe("google");
    expect(validGoogle.normalizedConfig.transport).toBe("websocket");

    const validVercel = validateLiveAudioConfig({
      provider: "vercel",
      model: "openai/gpt-live-1",
      voice: "gleam"
    });
    expect(validVercel.valid).toBe(true);
    expect(validVercel.normalizedConfig.provider).toBe("vercel");
    expect(validVercel.normalizedConfig.transport).toBe("websocket");

    const invalidWebRtcOnVercel = validateLiveAudioConfig({
      provider: "vercel",
      transport: "webrtc"
    });
    expect(invalidWebRtcOnVercel.valid).toBe(false);
    expect(invalidWebRtcOnVercel.error).toContain("does not support WebRTC transport");

    const invalidWebRtcOnGoogle = validateLiveAudioConfig({
      provider: "google",
      transport: "webrtc"
    });
    expect(invalidWebRtcOnGoogle.valid).toBe(false);
    expect(invalidWebRtcOnGoogle.error).toContain("does not support WebRTC transport");

    const invalidModelOnAmazon = validateLiveAudioConfig({
      provider: "amazon",
      model: "gpt-live-1"
    });
    expect(invalidModelOnAmazon.valid).toBe(false);
    expect(invalidModelOnAmazon.error).toContain("is not supported by provider \"Amazon Nova\"");
  });

  it("validates voiceRealtimeSessionRequestSchema with backwards compatibility", () => {
    const legacyPayload = {
      offerSdp: "v=0\r\no=- 0 0 IN IP4 127.0.0.1\r\ns=Space Voice\r\nt=0 0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n",
      model: "gpt-live-1",
      language: "el"
    };
    const parsedLegacy = voiceRealtimeSessionRequestSchema.parse(legacyPayload);
    expect(parsedLegacy.provider).toBe("openai");
    expect(parsedLegacy.offerSdp).toBe(legacyPayload.offerSdp);

    const googlePayload = {
      provider: "google",
      model: "gemini-2.5-flash-native-audio-latest",
      voice: "Aoede",
      language: "el"
    };
    const parsedGoogle = voiceRealtimeSessionRequestSchema.parse(googlePayload);
    expect(parsedGoogle.provider).toBe("google");
    expect(parsedGoogle.model).toBe("gemini-2.5-flash-native-audio-latest");
    expect(parsedGoogle.offerSdp).toBeUndefined();

    const responsePayload = {
      answerSdp: "v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=OpenAI\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n",
      provider: "openai"
    };
    const parsedResponse = voiceRealtimeSessionResponseSchema.parse(responsePayload);
    expect(parsedResponse.answerSdp).toBeDefined();

    const wsResponsePayload = {
      websocketUrl: "wss://generativelanguage.googleapis.com/ws/...",
      sessionId: "gemini_sess_123",
      provider: "google"
    };
    const parsedWsResponse = voiceRealtimeSessionResponseSchema.parse(wsResponsePayload);
    expect(parsedWsResponse.websocketUrl).toBe("wss://generativelanguage.googleapis.com/ws/...");
  });
});
