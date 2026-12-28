import { z } from "zod";
import { type LiveAudioProviderId } from "./schemas.js";
import { SPACE_INSTALL_ROOT } from "./host-paths.js";

export const liveAudioTransportTypeSchema = z.enum(["webrtc", "websocket"]);
export type LiveAudioTransportType = z.infer<typeof liveAudioTransportTypeSchema>;

export interface LiveAudioModel {
  id: string;
  label: string;
  description: string;
  providerId: LiveAudioProviderId;
  defaultVoice: string;
  nativeAudio: boolean;
  /** The provider voices this model speaks; absent means all of them, empty means it never speaks. */
  voiceIds?: string[];
  /** Short tag shown next to the model in pickers, e.g. "Offline". */
  badge?: string;
  capabilities: {
    bidirectionalAudio: boolean;
    speechToSpeech: boolean;
    /** Transcription only: the model hears speech and returns text, it never speaks. */
    speechToText?: boolean;
    interruption: boolean;
    tools: boolean;
    vision: boolean;
  };
}

export interface LiveAudioVoice {
  id: string;
  label: string;
  providerId: LiveAudioProviderId;
  gender?: "female" | "male" | "neutral";
  description?: string;
}

export interface LiveAudioProviderDescriptor {
  id: LiveAudioProviderId;
  displayName: string;
  description: string;
  transport: LiveAudioTransportType;
  defaultModel: string;
  defaultVoice: string;
  models: LiveAudioModel[];
  voices: LiveAudioVoice[];
  supportsWebRtc: boolean;
  supportsWebSocket: boolean;
  supportsVision: boolean;
  supportsTools: boolean;
  supportsInterruption: boolean;
  credentialEnvVars: string[];
  credentialKeyFiles: string[];
}

// The Realtime models reject the GPT-Live-only voices gleam, bossa and tempo (REALTIME_VOICES in apps/api/src/live-openai-model-fallback.ts).
const OPENAI_REALTIME_VOICE_IDS = ["alloy", "ash", "ballad", "coral", "echo", "sage", "shimmer", "marin", "cedar"];
// Voices checked against the live APIs on 2026-11-08 (Sonic voices are Cartesia ids; their names are not published here).
const SONIC_VOICES: Omit<LiveAudioVoice, "providerId">[] = [
  { id: "9626c31c-bec5-4cca-baa8-f8ba9e84c8bc", label: "Sonic voice 1", gender: "female", description: "Cartesia Sonic 3.6" },
  { id: "794f9389-aac1-45b6-b726-9d9369183238", label: "Sonic voice 2", gender: "female", description: "Cartesia Sonic 3.6" },
  { id: "a167e0f3-df7e-4d52-a9c3-f949145efdab", label: "Sonic voice 3", gender: "male", description: "Cartesia Sonic 3.6" },
  { id: "f786b574-daa5-4673-aa0c-cbe3e8534c02", label: "Sonic voice 4", gender: "male", description: "Cartesia Sonic 3.6" }
];
const RIME_VOICES = [["celeste", "female"], ["luna", "female"], ["astra", "female"], ["orion", "male"]] as const;
const INWORLD_VOICES = [["Ashley", "female"], ["Olivia", "female"], ["Dennis", "male"], ["Alex", "male"]] as const;
const MURF_VOICES: Omit<LiveAudioVoice, "providerId">[] = [
  { id: "en-US-natalie", label: "Natalie", gender: "female", description: "Murf Falcon, EN-US" },
  { id: "el-GR-stavros", label: "Stavros", gender: "male", description: "Murf Falcon, Greek" }
];

/** A grant cascade provider: speech to text, Space's voice delegate (tools), the grant's streaming voice. */
function grantProvider(id: LiveAudioProviderId, displayName: string, description: string, credentialKeyFiles: string[], credentialEnvVars: string[],
  models: [id: string, label: string, description: string, defaultVoice: string, voiceIds?: string[]][], voices: LiveAudioVoice[]): LiveAudioProviderDescriptor {
  return {
    id, displayName, description, transport: "websocket", defaultModel: models[0]![0], defaultVoice: models[0]![3],
    supportsWebRtc: false, supportsWebSocket: true, supportsVision: false, supportsTools: true, supportsInterruption: true,
    credentialEnvVars, credentialKeyFiles, voices,
    models: models.map(([modelId, label, modelDescription, defaultVoice, voiceIds]) => ({
      id: modelId, label, description: modelDescription, providerId: id, defaultVoice, nativeAudio: false, ...(voiceIds ? { voiceIds } : {}),
      capabilities: { bidirectionalAudio: true, speechToSpeech: true, interruption: true, tools: true, vision: false }
    }))
  };
}

// Fish Audio models (docs.fish.audio, 2026-12): the first speech to text model is the default and needs no id suffix.
const FISH_TTS_MODELS = [["s3-pro", "S3 Pro"], ["s3-pro-free", "S3 Pro Free"], ["drama-3", "Drama 3"], ["s2.1-pro", "S2.1 Pro"], ["s2-pro", "S2 Pro"], ["s1", "S1"]] as const;
const FISH_ASR_MODELS = [["transcribe-stream-2", "Transcribe Stream 2"], ["transcribe-stream-1", "Transcribe Stream 1"]] as const;

/** A Fish model id ("s3-pro", "drama-3+transcribe-stream-1") as the Fish text to speech and speech to text model ids; null when it is not one. */
export function fishModelParts(modelId?: string | null): { tts: string; asr: string } | null {
  const [tts, asr = FISH_ASR_MODELS[0][0], extra] = String(modelId ?? "").trim().split("+");
  if (extra !== undefined || !FISH_TTS_MODELS.some(([id]) => id === tts) || !FISH_ASR_MODELS.some(([id]) => id === asr)) return null;
  return { tts: tts!, asr };
}

export const LIVE_AUDIO_PROVIDERS: Record<LiveAudioProviderId, LiveAudioProviderDescriptor> = {
  openai: {
    id: "openai",
    displayName: "OpenAI",
    description: "OpenAI Realtime voice conversation via WebRTC",
    transport: "webrtc",
    defaultModel: "gpt-live-1.1",
    defaultVoice: "gleam",
    supportsWebRtc: true,
    supportsWebSocket: true,
    supportsVision: true,
    supportsTools: true,
    supportsInterruption: true,
    credentialEnvVars: ["SPACE_VOICE_TRANSCRIPTION_KEY_FILE", "OPENAI_API_KEY"],
    credentialKeyFiles: [`${SPACE_INSTALL_ROOT}/secrets/space-openai-voice.key`],
    models: [
      {
        id: "gpt-live-1.1",
        label: "gpt-live-1.1",
        description: "Newest OpenAI Live WebRTC duplex audio model",
        providerId: "openai",
        defaultVoice: "gleam",
        nativeAudio: true,
        capabilities: {
          bidirectionalAudio: true,
          speechToSpeech: true,
          interruption: true,
          tools: true,
          vision: true
        }
      },
      {
        id: "gpt-live-1",
        label: "gpt-live-1",
        description: "Standard OpenAI Live WebRTC duplex audio model",
        providerId: "openai",
        defaultVoice: "gleam",
        nativeAudio: true,
        capabilities: {
          bidirectionalAudio: true,
          speechToSpeech: true,
          interruption: true,
          tools: true,
          vision: true
        }
      },
      {
        id: "gpt-realtime-2.1",
        label: "GPT-Realtime 2.1",
        description: "Next-generation OpenAI Realtime speech model",
        providerId: "openai",
        defaultVoice: "alloy",
        voiceIds: OPENAI_REALTIME_VOICE_IDS,
        nativeAudio: true,
        capabilities: {
          bidirectionalAudio: true,
          speechToSpeech: true,
          interruption: true,
          tools: true,
          vision: true
        }
      },
      {
        id: "gpt-realtime-2.1-mini",
        label: "GPT-Realtime 2.1 Mini",
        description: "Fast lightweight OpenAI Realtime speech model",
        providerId: "openai",
        defaultVoice: "alloy",
        voiceIds: OPENAI_REALTIME_VOICE_IDS,
        nativeAudio: true,
        capabilities: {
          bidirectionalAudio: true,
          speechToSpeech: true,
          interruption: true,
          tools: true,
          vision: true
        }
      },
      {
        id: "gpt-transcribe",
        label: "gpt-transcribe",
        description: "Real-time speech-to-text transcription only",
        providerId: "openai",
        defaultVoice: "alloy",
        voiceIds: [],
        nativeAudio: false,
        capabilities: {
          bidirectionalAudio: false,
          speechToSpeech: false,
          speechToText: true,
          interruption: false,
          tools: false,
          vision: false
        }
      }
    ],
    voices: [
      { id: "gleam", label: "Gleam", providerId: "openai", gender: "female", description: "Clear, warm and conversational" },
      { id: "alloy", label: "Alloy", providerId: "openai", gender: "neutral", description: "Neutral and balanced" },
      { id: "ash", label: "Ash", providerId: "openai", gender: "male", description: "Calm and understated" },
      { id: "ballad", label: "Ballad", providerId: "openai", gender: "male", description: "Lyrical and expressive" },
      { id: "coral", label: "Coral", providerId: "openai", gender: "female", description: "Friendly and bright" },
      { id: "echo", label: "Echo", providerId: "openai", gender: "male", description: "Warm and engaging" },
      { id: "sage", label: "Sage", providerId: "openai", gender: "female", description: "Smooth and natural" },
      { id: "shimmer", label: "Shimmer", providerId: "openai", gender: "female", description: "Bright and clear" },
      { id: "bossa", label: "Bossa", providerId: "openai", gender: "neutral", description: "Dynamic and melodious" },
      { id: "tempo", label: "Tempo", providerId: "openai", gender: "male", description: "Fast and confident" },
      { id: "marin", label: "Marin", providerId: "openai", gender: "female", description: "Gentle and measured" },
      { id: "cedar", label: "Cedar", providerId: "openai", gender: "male", description: "Deep and steady" }
    ]
  },
  google: {
    id: "google",
    displayName: "Google Gemini",
    description: "Google Gemini 4 / 3.8 / 3.1 & 2.5 Live bidirectional voice streaming",
    transport: "websocket",
    defaultModel: "gemini-4-live",
    defaultVoice: "Aoede",
    supportsWebRtc: false,
    supportsWebSocket: true,
    supportsVision: true,
    supportsTools: true,
    supportsInterruption: true,
    credentialEnvVars: [
      "SPACE_GOOGLE_VOICE_KEY_FILE",
      "SPACE_GEMINI_VOICE_KEY_FILE",
      "GEMINI_API_KEY",
      "GOOGLE_API_KEY"
    ],
    credentialKeyFiles: [
      `${SPACE_INSTALL_ROOT}/secrets/space-google-voice.key`,
      `${SPACE_INSTALL_ROOT}/secrets/space-gemini-voice.key`
    ],
    models: [
      {
        id: "gemini-4-live",
        label: "Gemini 4 Live",
        description: "Newest Gemini Live real-time voice model",
        providerId: "google",
        defaultVoice: "Aoede",
        nativeAudio: true,
        capabilities: {
          bidirectionalAudio: true,
          speechToSpeech: true,
          interruption: true,
          tools: true,
          vision: true
        }
      },
      {
        id: "gemini-3.8-live",
        label: "Gemini 3.8 Live",
        description: "Ultra-low latency real-time voice streaming foundation model",
        providerId: "google",
        defaultVoice: "Aoede",
        nativeAudio: true,
        capabilities: {
          bidirectionalAudio: true,
          speechToSpeech: true,
          interruption: true,
          tools: true,
          vision: true
        }
      },
      {
        id: "gemini-3.8-live-extended-thinking",
        label: "Gemini 3.8 Live Extended Thinking",
        description: "High-reasoning live audio-to-audio model with background reasoning",
        providerId: "google",
        defaultVoice: "Charon",
        nativeAudio: true,
        capabilities: {
          bidirectionalAudio: true,
          speechToSpeech: true,
          interruption: true,
          tools: true,
          vision: true
        }
      },
      {
        id: "gemini-3.1-flash-live-preview",
        label: "Gemini 3.1 Flash Live Preview",
        description: "Gemini 3.1 Flash live multimodal streaming preview",
        providerId: "google",
        defaultVoice: "Kore",
        nativeAudio: true,
        capabilities: {
          bidirectionalAudio: true,
          speechToSpeech: true,
          interruption: true,
          tools: true,
          vision: true
        }
      },
      {
        id: "gemini-2.5-flash-native-audio-latest",
        label: "Gemini 2.5 Flash Native Audio",
        description: "Sub-second low latency native speech-to-speech architecture",
        providerId: "google",
        defaultVoice: "Fenrir",
        nativeAudio: true,
        capabilities: {
          bidirectionalAudio: true,
          speechToSpeech: true,
          interruption: true,
          tools: true,
          vision: true
        }
      },
      {
        id: "gemini-2.5-flash",
        label: "Gemini 2.5 Flash Live",
        description: "Gemini 2.5 Flash live multimodal streaming",
        providerId: "google",
        defaultVoice: "Puck",
        nativeAudio: true,
        capabilities: {
          bidirectionalAudio: true,
          speechToSpeech: true,
          interruption: true,
          tools: true,
          vision: true
        }
      }
    ],
    voices: [
      { id: "Aoede", label: "Aoede", providerId: "google", gender: "female", description: "Melodic and natural" },
      { id: "Charon", label: "Charon", providerId: "google", gender: "male", description: "Deep and measured" },
      { id: "Fenrir", label: "Fenrir", providerId: "google", gender: "male", description: "Authoritative and clear" },
      { id: "Kore", label: "Kore", providerId: "google", gender: "female", description: "Warm and bright" },
      { id: "Puck", label: "Puck", providerId: "google", gender: "male", description: "Playful and animated" }
    ]
  },
  amazon: {
    id: "amazon",
    displayName: "Amazon Nova",
    description: "Amazon Nova 2 Sonic real-time speech-to-speech via Bedrock",
    transport: "websocket",
    defaultModel: "amazon.nova-2-5-sonic",
    defaultVoice: "en-US-Jenny",
    supportsWebRtc: false,
    supportsWebSocket: true,
    supportsVision: false,
    supportsTools: true,
    supportsInterruption: true,
    credentialEnvVars: [
      "SPACE_AWS_VOICE_KEY_FILE",
      "AWS_ACCESS_KEY_ID",
      "AWS_SECRET_ACCESS_KEY"
    ],
    credentialKeyFiles: [
      `${SPACE_INSTALL_ROOT}/secrets/space-aws-voice.key`
    ],
    models: [
      {
        id: "amazon.nova-2-5-sonic",
        label: "Nova 2.5 Sonic",
        description: "Newest Nova Sonic speech-to-speech model (us-east-1, us-west-2, eu-north-1, ap-northeast-1)",
        providerId: "amazon",
        defaultVoice: "en-US-Jenny",
        nativeAudio: true,
        capabilities: {
          bidirectionalAudio: true,
          speechToSpeech: true,
          interruption: true,
          tools: true,
          vision: false
        }
      },
      {
        id: "amazon.nova-2-sonic-v1:0",
        label: "Amazon Nova 2 Sonic",
        description: "Second-generation real-time speech-to-speech foundation model",
        providerId: "amazon",
        defaultVoice: "en-US-Jenny",
        nativeAudio: true,
        capabilities: {
          bidirectionalAudio: true,
          speechToSpeech: true,
          interruption: true,
          tools: true,
          vision: false
        }
      }
    ],
    voices: [
      { id: "en-US-Jenny", label: "Jenny", providerId: "amazon", gender: "female", description: "Expressive and warm" },
      { id: "Matthew", label: "Matthew", providerId: "amazon", gender: "male", description: "Natural and conversational" },
      { id: "Ruth", label: "Ruth", providerId: "amazon", gender: "female", description: "Warm and reassuring" },
      { id: "Stephen", label: "Stephen", providerId: "amazon", gender: "male", description: "Dynamic and articulate" },
      { id: "Tiffany", label: "Tiffany", providerId: "amazon", gender: "female", description: "Clear and energetic" }
    ]
  },
  local: {
    id: "local",
    displayName: "Local PC (Qwen3 Greek)",
    description: "Self-hosted local speech service",
    transport: "websocket",
    defaultModel: "local-qwen3-greek",
    defaultVoice: "default",
    supportsWebRtc: false,
    supportsWebSocket: true,
    supportsVision: false,
    supportsTools: false,
    supportsInterruption: false,
    credentialEnvVars: ["SPACE_LOCAL_VOICE_PROVIDER_TOKEN"],
    credentialKeyFiles: [],
    models: [
      {
        id: "local-qwen3-greek",
        label: "Local Qwen3 Greek (PC)",
        description: "Self-hosted local streaming voice service",
        providerId: "local",
        defaultVoice: "default",
        nativeAudio: true,
        capabilities: {
          bidirectionalAudio: true,
          speechToSpeech: true,
          interruption: false,
          tools: false,
          vision: false
        }
      },
      {
        id: "local-sensevoice-small",
        label: "Local SenseVoice-Small (INT8 Offline)",
        description: "Offline speech-to-text on this server (sherpa-onnx); English, Chinese, Japanese, Korean, Cantonese; no Greek",
        providerId: "local",
        defaultVoice: "default",
        voiceIds: [],
        nativeAudio: true,
        badge: "Offline",
        capabilities: { bidirectionalAudio: false, speechToSpeech: false, speechToText: true, interruption: false, tools: false, vision: false }
      }
    ],
    voices: [
      { id: "default", label: "Default Greek Voice", providerId: "local", gender: "neutral", description: "Local synthesized Greek voice" }
    ]
  },
  fish: {
    id: "fish",
    displayName: "Fish Audio",
    description: "Fish Audio realtime speech to text, Space's voice delegate with tools, and Fish Audio text to speech",
    transport: "websocket",
    defaultModel: "s3-pro",
    defaultVoice: "c70cfb98867a4bfb9ae20d2401257b92",
    supportsWebRtc: false,
    supportsWebSocket: true,
    supportsVision: false,
    supportsTools: true,
    supportsInterruption: true,
    credentialEnvVars: [],
    credentialKeyFiles: [`${SPACE_INSTALL_ROOT}/secrets/space-fish-audio.key`],
    // Every text to speech model Fish's live socket takes, each over either realtime speech to text model.
    models: FISH_ASR_MODELS.flatMap(([asr, asrLabel], i) => FISH_TTS_MODELS.map(([tts, ttsLabel]) => ({
      id: i ? `${tts}+${asr}` : tts,
      label: i ? `${ttsLabel} · ${asrLabel}` : ttsLabel,
      description: `Fish Audio ${ttsLabel} text to speech behind realtime speech to text (${asr})`,
      providerId: "fish" as const,
      defaultVoice: "c70cfb98867a4bfb9ae20d2401257b92",
      nativeAudio: false,
      capabilities: { bidirectionalAudio: true, speechToSpeech: true, interruption: true, tools: true, vision: false }
    }))),
    // Fish Audio's public Drama 3 voices (model ids); the operator's own Fish voices can be added here.
    voices: [
      { id: "c70cfb98867a4bfb9ae20d2401257b92", label: "Delia", providerId: "fish", gender: "female", description: "EN-US, female" },
      { id: "bf322df2096a46f18c579d0baa36f41d", label: "Adrian", providerId: "fish", gender: "male", description: "EN-US, male" },
      { id: "f3a2b90078d54a65af4b95f63bc7798e", label: "Sheila", providerId: "fish", gender: "female", description: "EN-US, female" }
    ]
  },
  // Startup grants (operator 2026-11-08, plan clipboard:dwUAko_YB9yG): cascades through Space's grant bridge
  // (apps/api/src/grant-voice-bridge.ts): the grant's speech to text, Space's voice delegate with tools, the grant's voice.
  livekit: grantProvider("livekit", "LiveKit Inference", "LiveKit Inference speech to text (Deepgram Nova 3), Space's voice delegate with tools, and LiveKit Inference voices (Sonic 3.6, Rime Coda, Inworld TTS 2)",
    [`${SPACE_INSTALL_ROOT}/secrets/space-livekit.env`], ["SPACE_LIVEKIT_ENV_FILE"], [
      ["livekit/cartesia-sonic-3", "Sonic 3.6 (LiveKit)", "Cartesia Sonic 3.6 through LiveKit Inference", SONIC_VOICES[0]!.id, SONIC_VOICES.map((voice) => voice.id)],
      ["livekit/rime-arcana", "Rime Coda (LiveKit)", "Rime Coda through LiveKit Inference", "celeste", RIME_VOICES.map(([id]) => id)],
      ["livekit/inworld-tts-1", "Inworld TTS 2 (LiveKit)", "Inworld TTS 2 through LiveKit Inference", "Ashley", INWORLD_VOICES.map(([id]) => id)]
    ], [
      ...SONIC_VOICES.map((voice) => ({ ...voice, providerId: "livekit" as const })),
      ...RIME_VOICES.map(([id, gender]) =>
        ({ id, label: `Rime ${id[0]!.toUpperCase()}${id.slice(1)}`, providerId: "livekit" as const, gender, description: "Rime Coda" })),
      ...INWORLD_VOICES.map(([id, gender]) =>
        ({ id, label: `Inworld ${id}`, providerId: "livekit" as const, gender, description: "Inworld TTS 2" }))
    ]),
  cartesia: grantProvider("cartesia", "Cartesia (Ink + Sonic 3.6)", "Cartesia Ink speech to text, Space's voice delegate with tools, and Cartesia Sonic 3.6",
    [`${SPACE_INSTALL_ROOT}/secrets/space-cartesia.key`], ["SPACE_CARTESIA_KEY_FILE", "CARTESIA_API_KEY"], [
      ["cartesia/sonic-3", "Sonic 3.6", "Cartesia Sonic 3.6 behind Cartesia Ink speech to text", SONIC_VOICES[0]!.id]
    ], SONIC_VOICES.map((voice) => ({ ...voice, providerId: "cartesia" as const }))),
  murf: grantProvider("murf", "Murf AI (Falcon)", "AssemblyAI (or LiveKit) speech to text, Space's voice delegate with tools, and Murf Falcon streaming voices",
    [`${SPACE_INSTALL_ROOT}/secrets/space-murf.key`], ["SPACE_MURF_KEY_FILE", "MURF_API_KEY"], [
      ["murf/falcon", "Falcon 2.1", "Murf Falcon 2.1 streaming text to speech", MURF_VOICES[0]!.id]
    ], MURF_VOICES.map((voice) => ({ ...voice, providerId: "murf" as const }))),
  assemblyai: grantProvider("assemblyai", "AssemblyAI Universal-Streaming", "AssemblyAI STT 3.7 Realtime speech to text, Space's voice delegate with tools, and a Murf or Sonic 3.6 voice",
    [`${SPACE_INSTALL_ROOT}/secrets/space-assemblyai.key`], ["SPACE_ASSEMBLYAI_KEY_FILE", "ASSEMBLYAI_API_KEY"], [
      ["assemblyai/universal-streaming-murf", "Universal-Streaming + Murf Falcon", "AssemblyAI speech to text with a Murf Falcon voice", MURF_VOICES[0]!.id, MURF_VOICES.map((voice) => voice.id)],
      ["assemblyai/universal-streaming-sonic", "Universal-Streaming + Sonic 3.6", "AssemblyAI speech to text with Cartesia Sonic 3.6", SONIC_VOICES[0]!.id, SONIC_VOICES.map((voice) => voice.id)]
    ], [...MURF_VOICES, ...SONIC_VOICES].map((voice) => ({ ...voice, providerId: "assemblyai" as const }))),
  deepgram: grantProvider("deepgram", "Deepgram Flux", "Deepgram Flux speech to text (Greek too), Space's voice delegate with tools, and Cartesia Sonic 3.6",
    [`${SPACE_INSTALL_ROOT}/secrets/space-deepgram.key`], ["SPACE_DEEPGRAM_KEY_FILE", "DEEPGRAM_API_KEY"], [
      ["deepgram/flux-sonic", "Flux + Sonic 3.6", "Deepgram Flux speech to text with Cartesia Sonic 3.6", SONIC_VOICES[0]!.id]
    ], SONIC_VOICES.map((voice) => ({ ...voice, providerId: "deepgram" as const }))),
  vercel: {
    id: "vercel",
    displayName: "Vercel AI Gateway",
    description: "Vercel AI Gateway GPT-Live voice conversation via WebSocket",
    transport: "websocket",
    defaultModel: "openai/gpt-live-1.1",
    defaultVoice: "gleam",
    supportsWebRtc: false,
    supportsWebSocket: true,
    supportsVision: true,
    supportsTools: true,
    supportsInterruption: true,
    credentialEnvVars: [
      "SPACE_VERCEL_VOICE_KEY_FILE",
      "SPACE_VERCEL_AI_GATEWAY_KEY_FILE",
      "AI_GATEWAY_API_KEY",
      "VERCEL_AI_GATEWAY_API_KEY"
    ],
    credentialKeyFiles: [
      `${SPACE_INSTALL_ROOT}/secrets/space-vercel-voice.key`,
      `${SPACE_INSTALL_ROOT}/secrets/space-vercel-ai-gateway.key`
    ],
    models: [
      {
        id: "openai/gpt-live-1.1",
        label: "gpt-live-1.1 (Vercel)",
        description: "Newest OpenAI Live duplex audio model routed via Vercel AI Gateway",
        providerId: "vercel",
        defaultVoice: "gleam",
        nativeAudio: true,
        capabilities: {
          bidirectionalAudio: true,
          speechToSpeech: true,
          interruption: true,
          tools: true,
          vision: true
        }
      },
      {
        id: "openai/gpt-live-1",
        label: "gpt-live-1 (Vercel)",
        description: "Standard OpenAI Live duplex audio model routed via Vercel AI Gateway",
        providerId: "vercel",
        defaultVoice: "gleam",
        nativeAudio: true,
        capabilities: {
          bidirectionalAudio: true,
          speechToSpeech: true,
          interruption: true,
          tools: true,
          vision: true
        }
      },
      {
        id: "openai/gpt-realtime-2.1",
        label: "GPT-Realtime 2.1 (Vercel)",
        description: "Next-generation OpenAI Realtime speech model routed via Vercel AI Gateway",
        providerId: "vercel",
        defaultVoice: "alloy",
        voiceIds: OPENAI_REALTIME_VOICE_IDS,
        nativeAudio: true,
        capabilities: {
          bidirectionalAudio: true,
          speechToSpeech: true,
          interruption: true,
          tools: true,
          vision: true
        }
      },
      {
        id: "openai/gpt-realtime-mini",
        label: "GPT-Realtime Mini (Vercel)",
        description: "Fast lightweight OpenAI Realtime model routed via Vercel AI Gateway",
        providerId: "vercel",
        defaultVoice: "alloy",
        voiceIds: OPENAI_REALTIME_VOICE_IDS,
        nativeAudio: true,
        capabilities: {
          bidirectionalAudio: true,
          speechToSpeech: true,
          interruption: true,
          tools: true,
          vision: true
        }
      }
    ],
    voices: [
      { id: "gleam", label: "Gleam", providerId: "vercel", gender: "female", description: "Clear, warm and conversational" },
      { id: "alloy", label: "Alloy", providerId: "vercel", gender: "neutral", description: "Neutral and balanced" },
      { id: "ash", label: "Ash", providerId: "vercel", gender: "male", description: "Calm and understated" },
      { id: "ballad", label: "Ballad", providerId: "vercel", gender: "male", description: "Lyrical and expressive" },
      { id: "coral", label: "Coral", providerId: "vercel", gender: "female", description: "Friendly and bright" },
      { id: "echo", label: "Echo", providerId: "vercel", gender: "male", description: "Warm and engaging" },
      { id: "sage", label: "Sage", providerId: "vercel", gender: "female", description: "Smooth and natural" },
      { id: "shimmer", label: "Shimmer", providerId: "vercel", gender: "female", description: "Bright and clear" },
      { id: "bossa", label: "Bossa", providerId: "vercel", gender: "neutral", description: "Dynamic and melodious" },
      { id: "tempo", label: "Tempo", providerId: "vercel", gender: "male", description: "Fast and confident" },
      { id: "marin", label: "Marin", providerId: "vercel", gender: "female", description: "Gentle and measured" },
      { id: "cedar", label: "Cedar", providerId: "vercel", gender: "male", description: "Deep and steady" }
    ]
  }
};

export function isLiveAudioProviderId(value: unknown): value is LiveAudioProviderId {
  return typeof value === "string" && value in LIVE_AUDIO_PROVIDERS;
}

export function getLiveAudioProvider(providerId?: string | null): LiveAudioProviderDescriptor {
  if (providerId && isLiveAudioProviderId(providerId)) {
    return LIVE_AUDIO_PROVIDERS[providerId];
  }
  return LIVE_AUDIO_PROVIDERS.openai;
}

export function getAllLiveAudioProviders(): LiveAudioProviderDescriptor[] {
  return Object.values(LIVE_AUDIO_PROVIDERS);
}

export function getModelsForProvider(providerId?: string | null): LiveAudioModel[] {
  return getLiveAudioProvider(providerId).models;
}

export function getVoicesForProvider(providerId?: string | null): LiveAudioVoice[] {
  return getLiveAudioProvider(providerId).voices;
}

/** The voices one model speaks: a voice of another model would be replaced by the model's default (grant-voice-bridge `grantVoice`). */
export function getVoicesForModel(providerId: string | null | undefined, modelId: string | null | undefined): LiveAudioVoice[] {
  const provider = getLiveAudioProvider(providerId);
  const only = provider.models.find((model) => model.id === modelId)?.voiceIds;
  return only ? provider.voices.filter((voice) => only.includes(voice.id)) : provider.voices;
}

export function getDefaultModelForProvider(providerId?: string | null): string {
  return getLiveAudioProvider(providerId).defaultModel;
}

export function getDefaultVoiceForProvider(providerId?: string | null): string {
  return getLiveAudioProvider(providerId).defaultVoice;
}

/** Providers that hear and speak through Space's bridge while Space's voice delegate answers (Fish and the startup grants). */
export const CASCADE_LIVE_PROVIDERS: ReadonlySet<LiveAudioProviderId> = new Set<LiveAudioProviderId>(["fish", "livekit", "cartesia", "murf", "assemblyai", "deepgram"]);

export function inferProviderFromModel(modelId?: string | null): LiveAudioProviderId {
  if (!modelId) return "openai";
  const trimmed = modelId.trim();
  if (trimmed.startsWith("gemini-")) return "google";
  if (trimmed.startsWith("amazon.nova") || trimmed.startsWith("nova-")) return "amazon";
  if (trimmed === "local-qwen3-greek" || trimmed.startsWith("local-")) return "local";
  if (fishModelParts(trimmed)) return "fish";
  for (const grant of ["livekit", "cartesia", "murf", "assemblyai", "deepgram"] as const) if (trimmed.startsWith(`${grant}/`)) return grant;
  if (trimmed.startsWith("openai/") || trimmed.includes("(Vercel)") || trimmed.startsWith("vercel/")) return "vercel";
  return "openai";
}

export function validateLiveAudioConfig(config: {
  provider?: string | null;
  model?: string | null;
  voice?: string | null;
  transport?: string | null;
}): {
  valid: boolean;
  error?: string;
  normalizedConfig: {
    provider: LiveAudioProviderId;
    model: string;
    voice: string;
    transport: LiveAudioTransportType;
  };
} {
  const providerId: LiveAudioProviderId =
    config.provider && isLiveAudioProviderId(config.provider)
      ? config.provider
      : inferProviderFromModel(config.model);

  const provider = LIVE_AUDIO_PROVIDERS[providerId];
  const model = config.model?.trim() || provider.defaultModel;
  const voice = config.voice?.trim() || provider.defaultVoice;
  const transport: LiveAudioTransportType =
    config.transport === "webrtc" || config.transport === "websocket"
      ? config.transport
      : provider.transport;

  // Validate model matches provider
  const modelExists = provider.models.some((m) => m.id === model);
  const isModelCompatible =
    modelExists ||
    (provider.id === "openai" && model.startsWith("gpt-")) ||
    (provider.id === "vercel" && (model.startsWith("openai/") || model.startsWith("gpt-") || model.startsWith("vercel/"))) ||
    (provider.id === "google" && model.startsWith("gemini-")) ||
    (provider.id === "amazon" && (model.startsWith("amazon.") || model.startsWith("nova-"))) ||
    (provider.id === "local" && model.startsWith("local-"));
  if (!isModelCompatible) {
    return {
      valid: false,
      error: `Model "${model}" is not supported by provider "${provider.displayName}".`,
      normalizedConfig: {
        provider: providerId,
        model: provider.defaultModel,
        voice: provider.defaultVoice,
        transport: provider.transport
      }
    };
  }

  // Validate transport matches provider capability
  if (transport === "webrtc" && !provider.supportsWebRtc) {
    return {
      valid: false,
      error: `Provider "${provider.displayName}" does not support WebRTC transport; use WebSocket.`,
      normalizedConfig: {
        provider: providerId,
        model,
        voice,
        transport: provider.transport
      }
    };
  }

  return {
    valid: true,
    normalizedConfig: {
      provider: providerId,
      model,
      voice,
      transport
    }
  };
}
