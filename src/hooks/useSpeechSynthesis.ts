import { useState, useEffect, useCallback, useRef } from 'react';
import { createReverbNodes } from '../utils/audioUtils';
import { generateAudioTts } from '../services/generateAudioTts';
import { splitTextIntoChunks } from '../services/geminiService';

type AudioContextCtor = typeof AudioContext;

const getAudioContext = (): AudioContext => {
  const ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext;
  if (!ctor) throw new Error('This browser has no audio support.');
  return new ctor({ latencyHint: 'interactive' });
};

const isPcmMimeType = (mimeType?: string) => (mimeType || '').toLowerCase().includes('pcm');

async function decodePcmData(audioCtx: AudioContext, base64: string, mimeType?: string): Promise<AudioBuffer> {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  if (isPcmMimeType(mimeType)) {
    const rateMatch = (mimeType || '').match(/rate=(\d+)/i);
    const sampleRate = rateMatch ? parseInt(rateMatch[1], 10) : 24000;
    const data = bytes.length % 2 === 0 ? bytes.buffer : bytes.buffer.slice(0, bytes.length - 1);
    const i16 = new Int16Array(data);
    const f32 = new Float32Array(i16.length);
    for (let i = 0; i < i16.length; i++) f32[i] = i16[i] / 32768;
    const buffer = audioCtx.createBuffer(1, f32.length, sampleRate);
    buffer.copyToChannel(f32, 0);
    return buffer;
  }
  return await audioCtx.decodeAudioData(bytes.buffer.slice(0));
}

export const useSpeechSynthesis = () => {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const audioContextRef = useRef<AudioContext | null>(null);
  const currentSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const currentUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const cancelVersionRef = useRef(0);
  const audioQueueRef = useRef<{ text: string; options: any; callbacks?: any }[]>([]);
  const isProcessingQueueRef = useRef(false);
  const boundaryIntervalRef = useRef<any>(null);
  const currentTextRef = useRef('');
  const currentOptionsRef = useRef<any>(null);
  const currentCallbacksRef = useRef<any>(null);
  const [isPausedAudio, setIsPausedAudio] = useState(false);

  useEffect(() => {
    const loadVoices = () => setVoices(window.speechSynthesis?.getVoices() || []);
    loadVoices();
    window.speechSynthesis?.addEventListener('voiceschanged', loadVoices);
    return () => window.speechSynthesis?.removeEventListener('voiceschanged', loadVoices);
  }, []);

  /* Release the audio device and any running speech when the screen closes. */
  useEffect(() => {
    return () => {
      try {
        window.speechSynthesis?.cancel();
      } catch {
        /* ignore */
      }
      if (boundaryIntervalRef.current) clearInterval(boundaryIntervalRef.current);
      boundaryIntervalRef.current = null;
      const ctx = audioContextRef.current;
      audioContextRef.current = null;
      if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => undefined);
    };
  }, []);

  const ensureAudio = useCallback(async () => {
    if (!audioContextRef.current) audioContextRef.current = getAudioContext();
    const ctx = audioContextRef.current;
    if (ctx.state === 'suspended') await ctx.resume();
    return ctx;
  }, []);

  const resumeAudioContext = useCallback(async () => {
    try {
      await ensureAudio();
      if (window.speechSynthesis?.paused) window.speechSynthesis.resume();
    } catch {
      /* ignore */
    }
  }, [ensureAudio]);

  const stopBoundary = useCallback(() => {
    if (boundaryIntervalRef.current) clearInterval(boundaryIntervalRef.current);
    boundaryIntervalRef.current = null;
  }, []);

  const processQueue = useCallback(async () => {
    if (isProcessingQueueRef.current) return;
    isProcessingQueueRef.current = true;
    while (audioQueueRef.current.length > 0) {
      if (cancelVersionRef.current > 0) break;
      const { text, options, callbacks } = audioQueueRef.current.shift()!;
      currentTextRef.current = text;
      currentOptionsRef.current = options;
      currentCallbacksRef.current = callbacks;

      if (options.voiceType === 'gemini' || options.ttsVoiceName) {
        const voiceName = options.ttsVoiceName || 'Charon';
        const audio = await generateAudioTts(text, voiceName, options.lang);
        if (!audio || cancelVersionRef.current > 0) continue;
        const ctx = await ensureAudio();
        const buffer = await decodePcmData(ctx, audio.data, audio.mimeType);
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        const gain = ctx.createGain();
        gain.gain.value = (options.volume ?? 1) * ((options.speechRate ?? 1) > 0 ? 1 : 1);
        if (options.reverb && options.reverb > 0) {
          const rn = createReverbNodes(ctx, options.reverb);
          source.connect(rn.dryNode);
          rn.dryNode.connect(gain);
          source.connect(rn.convolver);
          rn.convolver.connect(rn.wetNode);
          rn.wetNode.connect(gain);
        } else {
          source.connect(gain);
        }
        gain.connect(ctx.destination);
        currentSourceRef.current = source;
        callbacks?.onStart?.();
        setIsSpeaking(true);
        source.start();
        await new Promise<void>((resolve) => {
          let done = false;
          source.onended = () => {
            if (done) return;
            done = true;
            setIsSpeaking(false);
            callbacks?.onEnd?.();
            resolve();
          };
        });
      } else {
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.rate = options.speechRate ?? 1;
        utterance.pitch = options.speechPitch ?? 1;
        const voicesList = voices;
        if (options.voiceURI) {
          const v = voicesList.find((x) => x.voiceURI === options.voiceURI);
          if (v) utterance.voice = v;
        } else if (options.lang) {
          const v = voicesList.find((x) => x.lang?.toLowerCase() === String(options.lang).toLowerCase()) || voicesList.find((x) => x.lang?.toLowerCase().startsWith(String(options.lang).split('-')[0].toLowerCase()));
          if (v) utterance.voice = v;
        }
        if (options.lang) utterance.lang = options.lang;
        currentUtteranceRef.current = utterance;
        callbacks?.onStart?.();
        setIsSpeaking(true);
        let lastChar = 0;
        stopBoundary();
        boundaryIntervalRef.current = setInterval(() => {
          const n = utterance.text.length;
          if (n !== lastChar) {
            lastChar = n;
            callbacks?.onBoundary?.(n);
          }
        }, 100);
        await new Promise<void>((resolve) => {
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            stopBoundary();
            setIsSpeaking(false);
            callbacks?.onEnd?.();
            resolve();
          };
          utterance.onend = finish;
          utterance.onerror = finish;
          window.speechSynthesis.speak(utterance);
        });
      }
    }
    isProcessingQueueRef.current = false;
  }, [voices, ensureAudio, stopBoundary]);

  const speak = useCallback(
    (text: string, options: any = {}, callbacks: any = {}) => {
      if (!text || !text.trim()) return;
      cancelVersionRef.current = 0;
      audioQueueRef.current.push({ text, options, callbacks });
      processQueue();
    },
    [processQueue]
  );

  const speakChunked = useCallback(
    (text: string, options: any = {}, callbacks: any = {}) => {
      const chunks = splitTextIntoChunks(text, 2000);
      chunks.forEach((chunk, i) => {
        const isLast = i === chunks.length - 1;
        audioQueueRef.current.push({
          text: chunk,
          options,
          callbacks: isLast ? callbacks : { onStart: i === 0 ? callbacks.onStart : undefined },
        });
      });
      processQueue();
    },
    [processQueue]
  );

  const cancel = useCallback(() => {
    cancelVersionRef.current += 1;
    audioQueueRef.current = [];
    stopBoundary();
    window.speechSynthesis?.cancel();
    if (currentSourceRef.current) {
      try {
        currentSourceRef.current.stop();
      } catch {
        /* ignore */
      }
      currentSourceRef.current = null;
    }
    setIsSpeaking(false);
  }, [stopBoundary]);

  const pause = useCallback(() => {
    window.speechSynthesis?.pause();
    setIsPausedAudio(true);
  }, []);

  const resume = useCallback(() => {
    window.speechSynthesis?.resume();
    setIsPausedAudio(false);
  }, []);

  return { speak, speakChunked, cancel, pause, resume, voices, isSpeaking, isPausedAudio, resumeAudioContext };
};
