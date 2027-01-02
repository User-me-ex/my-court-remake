import { useCallback, useEffect, useRef, useState } from 'react';
import { EndSensitivity, GoogleGenAI, Modality, StartSensitivity } from '@google/genai';
import type { LiveServerMessage, Session } from '@google/genai';
import { geminiApiBaseUrl, getApiKey, hasApiKey } from '../config';
import type { AppView, ChatMessage, Language } from '../types';
import { liveTranscriptService } from '../services/liveTranscriptService';
import { getLiveModelChain } from '../services/geminiService';
import { explainGeminiError } from '../services/errorText';
import { ASSISTANT_TOOLS, buildAssistantInstruction, buildDocumentReadingInstruction, buildNotesHelperInstruction, executeAssistantTool } from '../services/assistantCore';
import { storageService } from '../services/localStorageService';
import { appendTranscriptText } from '../services/liveTranscriptText';
import { buildLegalArgumentInstruction } from '../services/legalArgumentCore';

const INPUT_RATE = 16000;
const OUTPUT_RATE = 24000;
const CHUNK_SAMPLES = (INPUT_RATE * 40) / 1000;
/* The transcript is written to the chat soon after the turn ends, so the next turn starts clean. */
const TURN_FINALIZE_DELAY_MS = 400;


const LANG_TO_LOCALE: Record<string, string> = {
  en: 'en-US',
  es: 'es-ES',
  fr: 'fr-FR',
  de: 'de-DE',
  hi: 'hi-IN',
  bn: 'bn-BD',
  'hi-ur': 'hi-IN',
};

export interface LiveVoiceOptions {
  language: Language;
  voiceName?: string;
  currentView?: AppView;
  /** Called after a tool changes something, so the app can refresh. */
  onToolResult?: () => void;
  /** True when "Argue like a lawyer" is on for Live AI. Read when the session starts. */
  lawyerMode?: boolean;
}

export type LiveVoiceStatus = 'idle' | 'connecting' | 'live';

const resumeAudio = async (ctx: AudioContext): Promise<void> => {
  if (ctx.state !== 'running') await ctx.resume();
  if (ctx.state !== 'running') {
    throw new Error('Audio could not be started. Press Start talking again and allow microphone access.');
  }
};

const toBase64 = (bytes: Uint8Array): string => {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
};

/* Live AI reads the user's prompts from Settings when the session starts. */
const instructionsFor = (languageName: string, currentView?: AppView, lawyerMode = false): string => {
  const customInstruction = storageService.getAppSettings().customPrompts.aiAssistant?.trim() || undefined;
  const base =
    buildAssistantInstruction({ languageName, isVoice: true, currentView, customInstruction }) +
    buildNotesHelperInstruction() +
    buildDocumentReadingInstruction();
  return lawyerMode ? `${base}\n\n${buildLegalArgumentInstruction()}` : base;
};

const CONTEXT_TURNS = 12;
const CONTEXT_MAX_CHARS = 2500;

/* A new live session has no memory of the earlier turns, so the recent live chat goes into the instruction. */
const recentConversationText = (): string => {
  const messages = liveTranscriptService.getMessages().slice(-CONTEXT_TURNS);
  if (messages.length === 0) return '';
  const lines = messages.map((message) => {
    const who = message.role === 'user' ? 'User' : 'You';
    return `${who}: ${message.content.replace(/\s+/g, ' ').trim()}`;
  });
  const text = lines.join(' ');
  return text.length > CONTEXT_MAX_CHARS ? text.slice(text.length - CONTEXT_MAX_CHARS) : text;
};

const conversationContextRule = (): string => {
  const recent = recentConversationText();
  if (!recent) return '';
  return ` The live conversation so far is below. Keep it in mind, and never ask again for a detail the user already gave. ${recent}`;
};

export const useGeminiLiveVoice = ({ language, voiceName, currentView, onToolResult, lawyerMode = false }: LiveVoiceOptions) => {
  const [status, setStatus] = useState<LiveVoiceStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [userText, setUserText] = useState('');
  const [modelText, setModelText] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>(() => liveTranscriptService.getMessages());
  const [activeModel, setActiveModel] = useState<string | null>(null);

  const sessionRef = useRef<Session | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const workletRef = useRef<AudioWorkletNode | null>(null);
  const sourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextPlayTimeRef = useRef(0);
  const mutedRef = useRef(false);
  const manualStopRef = useRef(false);
  const onToolResultRef = useRef(onToolResult);
  const userTextRef = useRef('');
  const modelTextRef = useRef('');
  const pendingToolCallsRef = useRef(0);
  const finishTimerRef = useRef<number | null>(null);
  const languageRef = useRef(language);
  const voiceNameRef = useRef(voiceName);
  const lawyerModeRef = useRef(lawyerMode);

  useEffect(() => {
    onToolResultRef.current = onToolResult;
  }, [onToolResult]);
  useEffect(() => {
    lawyerModeRef.current = lawyerMode;
  }, [lawyerMode]);
  useEffect(() => {
    languageRef.current = language;
  }, [language]);
  useEffect(() => {
    voiceNameRef.current = voiceName;
  }, [voiceName]);

  const stopPlayback = useCallback(() => {
    sourcesRef.current.forEach((source) => {
      try {
        source.stop();
      } catch {
        /* already stopped */
      }
    });
    sourcesRef.current.clear();
    nextPlayTimeRef.current = 0;
    setIsSpeaking(false);
  }, []);

  const playAudio = useCallback((base64: string) => {
    const ctx = outputCtxRef.current;
    if (!ctx) return;
    try {
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);

      const frameCount = Math.floor(bytes.length / 2);
      const samples = new Float32Array(frameCount);
      for (let i = 0; i < frameCount; i += 1) {
        const lo = bytes[i * 2];
        const hi = bytes[i * 2 + 1];
        let value = (hi << 8) | lo;
        if (value >= 0x8000) value -= 0x10000;
        samples[i] = value / 32768;
      }

      const buffer = ctx.createBuffer(1, frameCount, OUTPUT_RATE);
      buffer.copyToChannel(samples, 0);

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);

      const startAt = Math.max(ctx.currentTime + 0.02, nextPlayTimeRef.current);
      source.start(startAt);
      nextPlayTimeRef.current = startAt + buffer.duration;

      sourcesRef.current.add(source);
      setIsSpeaking(true);
      source.onended = () => {
        sourcesRef.current.delete(source);
        if (sourcesRef.current.size === 0) setIsSpeaking(false);
      };
    } catch {
      /* skip a broken audio chunk */
    }
  }, []);

  const appendMessage = useCallback((message: ChatMessage) => {
    const next = liveTranscriptService.append(message);
    setMessages(next);
  }, []);

  const finishTurn = useCallback(() => {
    const said = userTextRef.current.trim();
    const answer = modelTextRef.current.trim();
    userTextRef.current = '';
    modelTextRef.current = '';
    setUserText('');
    setModelText('');
    if (said) appendMessage({ role: 'user', content: said, timestamp: Date.now(), isVoice: true });
    if (answer) {
      appendMessage({ role: 'model', content: answer, timestamp: Date.now(), isVoice: true, isAiGenerated: true });
    }
  }, [appendMessage]);

  const clearFinishTimer = useCallback(() => {
    if (finishTimerRef.current !== null) {
      window.clearTimeout(finishTimerRef.current);
      finishTimerRef.current = null;
    }
  }, []);

  const scheduleFinishTurn = useCallback(() => {
    clearFinishTimer();
    finishTimerRef.current = window.setTimeout(() => {
      finishTimerRef.current = null;
      finishTurn();
    }, TURN_FINALIZE_DELAY_MS);
  }, [clearFinishTimer, finishTurn]);

  const teardown = useCallback(() => {
    stopPlayback();

    if (sessionRef.current) {
      try {
        sessionRef.current.close();
      } catch {
        /* ignore */
      }
      sessionRef.current = null;
    }

    if (workletRef.current) {
      try {
        workletRef.current.port.onmessage = null;
        workletRef.current.disconnect();
      } catch {
        /* ignore */
      }
      workletRef.current = null;
    }

    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          /* ignore */
        }
      });
      micStreamRef.current = null;
    }

    if (inputCtxRef.current && inputCtxRef.current.state !== 'closed') {
      void inputCtxRef.current.close().catch(() => undefined);
      inputCtxRef.current = null;
    }

    if (outputCtxRef.current && outputCtxRef.current.state !== 'closed') {
      void outputCtxRef.current.close().catch(() => undefined);
    }
    outputCtxRef.current = null;
  }, [stopPlayback]);

  const start = useCallback(async () => {
    if (status === 'connecting' || status === 'live') return;

    if (typeof window !== 'undefined' && !window.isSecureContext) {
      setError('Voice needs HTTPS or localhost.');
      return;
    }
    if (!hasApiKey()) {
      setError('Add your Gemini API key in Settings to use live voice.');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('This browser does not support microphone input.');
      return;
    }

    manualStopRef.current = false;
    clearFinishTimer();
    setError(null);
    setStatus('connecting');
    setUserText('');
    setModelText('');
    userTextRef.current = '';
    modelTextRef.current = '';
    pendingToolCallsRef.current = 0;

    try {
      const outCtx = new AudioContext({ sampleRate: OUTPUT_RATE });
      outputCtxRef.current = outCtx;

      const inCtx = new AudioContext({ sampleRate: INPUT_RATE });
      inputCtxRef.current = inCtx;
      const microphonePromise = navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      const audioResumePromise = Promise.all([resumeAudio(outCtx), resumeAudio(inCtx)]);
      const stream = await microphonePromise;
      micStreamRef.current = stream;
      await audioResumePromise;
      if (inCtx.state !== 'running') throw new Error('The microphone audio could not be started. Press Start talking and allow microphone access.');

      /* The local server adds the real key to the live WebSocket link. */
      const ai = new GoogleGenAI({
        apiKey: getApiKey(),
        httpOptions: { apiVersion: 'v1beta', baseUrl: geminiApiBaseUrl() },
      });
      const lang = languageRef.current;
      const locale = LANG_TO_LOCALE[lang.code] || 'en-US';
      const instruction = instructionsFor(lang.name || 'English', currentView, lawyerModeRef.current) + conversationContextRule();

      let session: Session | null = null;
      let connectedModel: string | null = null;
      let lastError: unknown = null;

      const connectWithTimeout = async (model: string): Promise<Session> => {
        let timedOut = false;
        let attemptFailed = false;
        let connectedSession: Session | null = null;
        const attempt = ai.live.connect({
            model,
            config: {
              responseModalities: [Modality.AUDIO],
              systemInstruction: { parts: [{ text: instruction }] },
              speechConfig: {
                languageCode: locale,
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: voiceNameRef.current || 'Aoede' },
                },
              },
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              realtimeInputConfig: {
                automaticActivityDetection: {
                  disabled: false,
                  startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_HIGH,
                  endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_HIGH,
                  /* Short padding and a short silence gap make the reply start sooner. */
                  prefixPaddingMs: 150,
                  silenceDurationMs: 450,
                },
              },
              /* App tools, including our own web search and page reader. */
              tools: [{ functionDeclarations: ASSISTANT_TOOLS }] as any,
            },
            callbacks: {
              onmessage: (message: LiveServerMessage) => {
                if (connectedSession && sessionRef.current !== connectedSession) return;
                const calls = message.toolCall?.functionCalls || [];
                if (calls.length > 0) {
                  const responseSession = sessionRef.current;
                  if (!responseSession) {
                    setError('Live AI received an app action before the session was ready.');
                    return;
                  }
                  pendingToolCallsRef.current += calls.length;
                  /* The same tool executor as text chat and notes. */
                  void (async () => {
                    const responses = await Promise.all(
                      calls.map(async (call) => {
                        try {
                          const outcome = await executeAssistantTool(
                            call.name || '',
                            (call.args as Record<string, unknown> | undefined) || {}
                          );
                          if (outcome.changed) onToolResultRef.current?.();
                          const base = { id: call.id, name: call.name, response: { result: outcome.result } };
                          return outcome.images && outcome.images.length > 0
                            ? {
                                ...base,
                                parts: outcome.images.map((image) => ({
                                  inlineData: { mimeType: image.mimeType, data: image.data },
                                })),
                              }
                            : base;
                        } catch (error) {
                          const reason = error instanceof Error ? error.message : 'Unknown error';
                          setError(`Live AI app action failed: ${reason}`);
                          return {
                            id: call.id,
                            name: call.name,
                            response: { result: `The app action failed: ${reason}` },
                          };
                        }
                      })
                    );
                    let responseSent = false;
                    try {
                      if (sessionRef.current === responseSession) {
                        responseSession.sendToolResponse({ functionResponses: responses });
                        responseSent = true;
                      }
                    } catch {
                      setError('A Live AI app action could not be completed. Try the request again.');
                    }
                    /* Write the count back on every path, and only then end the turn. */
                    if (sessionRef.current === responseSession) {
                      pendingToolCallsRef.current = Math.max(0, pendingToolCallsRef.current - responses.length);
                      if (!responseSent && pendingToolCallsRef.current === 0) scheduleFinishTurn();
                    }
                  })();
                }

                const content = message.serverContent;
                if (!content) return;

                if (content.interrupted) stopPlayback();

                if (content.inputTranscription?.text) {
                  if (finishTimerRef.current !== null) {
                    clearFinishTimer();
                    finishTurn();
                  }
                  userTextRef.current = appendTranscriptText(userTextRef.current, content.inputTranscription.text);
                  setUserText(userTextRef.current);
                }
                if (content.outputTranscription?.text) {
                  modelTextRef.current = appendTranscriptText(modelTextRef.current, content.outputTranscription.text);
                  setModelText(modelTextRef.current);
                }

                for (const part of content.modelTurn?.parts || []) {
                  if (part.inlineData?.data) playAudio(part.inlineData.data);
                }

                if (content.turnComplete && pendingToolCallsRef.current === 0) scheduleFinishTurn();
              },
              onerror: (event) => {
                if (manualStopRef.current) return;
                if (connectedSession && sessionRef.current !== connectedSession) return;
                attemptFailed = true;
                const message = (event as ErrorEvent)?.message || 'Live voice connection failed.';
                if (connectedSession) {
                  setError(explainGeminiError(message, 'live'));
                  setStatus('idle');
                  setActiveModel(null);
                  liveTranscriptService.setActive(false);
                  teardown();
                }
              },
              onclose: (event) => {
                if (manualStopRef.current) return;
                if (connectedSession && sessionRef.current !== connectedSession) return;
                attemptFailed = true;
                const closeEvent = event as CloseEvent;
                const reason = closeEvent?.reason;
                const code = closeEvent?.code;
                if (connectedSession) {
                  if (code === 1000 && !reason) {
                    setError('The live voice session ended. Press Start talking to begin again.');
                  } else {
                    setError(explainGeminiError(`${reason || ''} ${code ? `code ${code}` : ''}`.trim() || 'Live session closed', 'live'));
                  }
                  setStatus('idle');
                  setActiveModel(null);
                  liveTranscriptService.setActive(false);
                  teardown();
                }
              },
            },
          });

        const guard = new Promise<never>((_, reject) => {
          window.setTimeout(() => {
            timedOut = true;
            reject(new Error('Live connection timed out.'));
          }, 10000);
        });

        const connected = await Promise.race([attempt, guard]);
        if (timedOut) {
          try {
            connected.close();
          } catch {
            /* ignore */
          }
          throw new Error('Live connection timed out.');
        }
        if (attemptFailed) {
          connected.close();
          throw new Error('The live voice session closed before it was ready.');
        }
        connectedSession = connected;
        sessionRef.current = connected;
        return connected;
      };

      /* The model chosen in Settings first, then the fallbacks. */
      for (const model of getLiveModelChain()) {
        try {
          session = await connectWithTimeout(model);
          connectedModel = model;
          break;
        } catch (modelError) {
          lastError = modelError;
          session = null;
        }
      }

      if (!session) throw lastError || new Error('Could not connect to a live model.');
      if (manualStopRef.current) {
        try {
          session.close();
        } catch {
          /* ignore */
        }
        return;
      }

      sessionRef.current = session;
      setActiveModel(connectedModel);

      await inCtx.audioWorklet.addModule('/mic-processor.js');
      const worklet = new AudioWorkletNode(inCtx, 'mic-processor');
      workletRef.current = worklet;

      let pending = new Float32Array(0);
      worklet.port.onmessage = (event: MessageEvent<Float32Array>) => {
        if (mutedRef.current || !sessionRef.current) return;
        const incoming = event.data;
        const merged = new Float32Array(pending.length + incoming.length);
        merged.set(pending);
        merged.set(incoming, pending.length);
        pending = merged;

        while (pending.length >= CHUNK_SAMPLES) {
          const chunk = pending.slice(0, CHUNK_SAMPLES);
          pending = pending.slice(CHUNK_SAMPLES);
          const pcm = new Int16Array(chunk.length);
          for (let i = 0; i < chunk.length; i += 1) {
            const sample = Math.max(-1, Math.min(1, chunk[i]));
            pcm[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
          }
          try {
            sessionRef.current?.sendRealtimeInput({
              audio: {
                data: toBase64(new Uint8Array(pcm.buffer)),
                mimeType: `audio/pcm;rate=${INPUT_RATE}`,
              },
            });
          } catch {
            /* session may be closing */
          }
        }
      };

      const source = inCtx.createMediaStreamSource(stream);
      source.connect(worklet);
      worklet.connect(inCtx.destination);

      liveTranscriptService.setActive(true);
      setStatus('live');
    } catch (e) {
      teardown();
      liveTranscriptService.setActive(false);
      setStatus('idle');
      setActiveModel(null);
      setError(explainGeminiError(e, 'live'));
    }
  }, [clearFinishTimer, finishTurn, playAudio, scheduleFinishTurn, status, stopPlayback, teardown]);

  const stop = useCallback(() => {
    manualStopRef.current = true;
    clearFinishTimer();
    finishTurn();
    teardown();
    liveTranscriptService.setActive(false);
    setStatus('idle');
    setActiveModel(null);
    setIsMuted(false);
    mutedRef.current = false;
  }, [clearFinishTimer, finishTurn, teardown]);

  const toggleMute = useCallback(() => {
    mutedRef.current = !mutedRef.current;
    setIsMuted(mutedRef.current);
  }, []);

  const sendText = useCallback((text: string) => {
    const message = text.trim();
    if (!message) return false;
    if (!sessionRef.current || status !== 'live') {
      setError('Start Live AI before sending text.');
      return false;
    }
    try {
      clearFinishTimer();
      appendMessage({ role: 'user', content: message, timestamp: Date.now(), isVoice: true });
      userTextRef.current = '';
      modelTextRef.current = '';
      setUserText('');
      setModelText('');
      sessionRef.current.sendClientContent({
        turns: [{ role: 'user', parts: [{ text: message }] }],
        turnComplete: true,
      });
      return true;
    } catch {
      setError('The text message could not be sent. Try again.');
      return false;
    }
  }, [appendMessage, clearFinishTimer, status]);

  useEffect(() => {
    return () => {
      manualStopRef.current = true;
      clearFinishTimer();
      teardown();
      liveTranscriptService.setActive(false);
    };
  }, [clearFinishTimer, teardown]);

  return {
    status,
    error,
    isMuted,
    isSpeaking,
    userText,
    modelText,
    messages,
    activeModel,
    start,
    stop,
    toggleMute,
    sendText,
  };
};
