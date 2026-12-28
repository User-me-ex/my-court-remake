import { useState, useCallback, useEffect, useRef } from 'react';

type RecognitionCtor = new () => {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onstart: (() => void) | null;
  onresult: ((event: unknown) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onend: (() => void) | null;
};

const recognitionWindow = window as unknown as {
  SpeechRecognition?: RecognitionCtor;
  webkitSpeechRecognition?: RecognitionCtor;
};

const SpeechRecognitionAPI = recognitionWindow.SpeechRecognition || recognitionWindow.webkitSpeechRecognition;

interface Options {
  continuous?: boolean;
  onSpeechEnd?: (transcript: string) => void;
  onSpeechStart?: () => void;
}

export const useSpeechRecognition = (language: string, fallbackLanguage: string, options: Options = {}) => {
  const { continuous = false, onSpeechEnd, onSpeechStart } = options;
  const [isListening, setIsListening] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [error, setError] = useState<string | null>(null);
  const recognitionRef = useRef<any>(null);
  const startingRef = useRef(false);
  const intentionalStopRef = useRef(false);
  const fatalErrorRef = useRef(false);
  const restartTimerRef = useRef<number | null>(null);

  const onSpeechEndRef = useRef(onSpeechEnd);
  onSpeechEndRef.current = onSpeechEnd;
  const onSpeechStartRef = useRef(onSpeechStart);
  onSpeechStartRef.current = onSpeechStart;
  const languageRef = useRef(language || fallbackLanguage);
  languageRef.current = language || fallbackLanguage;
  const continuousRef = useRef(continuous);
  continuousRef.current = continuous;

  const initRecognition = useCallback(() => {
    if (!SpeechRecognitionAPI) return null;
    const recognition = new SpeechRecognitionAPI();
    recognition.lang = languageRef.current || 'en-US';
    recognition.continuous = continuousRef.current;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    return recognition;
  }, []);

  const stopListening = useCallback(() => {
    intentionalStopRef.current = true;
    startingRef.current = false;
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        /* ignore */
      }
    }
    setIsListening(false);
  }, []);

  const startListening = useCallback(() => {
    if (!SpeechRecognitionAPI) {
      setError('Speech recognition not supported in this browser.');
      return;
    }
    if (startingRef.current || isListening) return;
    startingRef.current = true;
    intentionalStopRef.current = false;
    fatalErrorRef.current = false;
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
    try {
      const recognition = initRecognition();
      if (!recognition) {
        startingRef.current = false;
        return;
      }
      recognitionRef.current = recognition;
      setTranscript('');
      setError(null);

      recognition.onstart = () => {
        startingRef.current = false;
        setIsListening(true);
        onSpeechStartRef.current?.();
      };
      recognition.onresult = (event: any) => {
        let interim = '';
        let final = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          const text = res[0].transcript;
          if (res.isFinal) final += text;
          else interim += text;
        }
        setTranscript(final || interim);
        if (final) {
          onSpeechEndRef.current?.(final.trim());
        }
      };
      recognition.onerror = (event: any) => {
        startingRef.current = false;
        const code = event?.error || 'Recognition error';
        if (code !== 'no-speech' && code !== 'aborted') fatalErrorRef.current = true;
        setError(code);
        if (fatalErrorRef.current) setIsListening(false);
      };
      recognition.onend = () => {
        startingRef.current = false;
        if (intentionalStopRef.current || !continuousRef.current || fatalErrorRef.current) {
          setIsListening(false);
          return;
        }
        /* Keep listening until the user clicks the mic again. */
        startingRef.current = true;
        restartTimerRef.current = window.setTimeout(() => {
          restartTimerRef.current = null;
          if (intentionalStopRef.current || !continuousRef.current || fatalErrorRef.current) {
            startingRef.current = false;
            setIsListening(false);
            return;
          }
          try {
            recognition.start();
          } catch {
            startingRef.current = false;
            setIsListening(false);
          }
        }, 150);
      };
      recognition.start();
    } catch {
      startingRef.current = false;
      setError('Failed to start recognition');
    }
  }, [initRecognition, isListening]);

  useEffect(() => {
    return () => {
      intentionalStopRef.current = true;
      if (restartTimerRef.current !== null) {
        window.clearTimeout(restartTimerRef.current);
        restartTimerRef.current = null;
      }
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          /* ignore */
        }
      }
    };
  }, []);

  return { isListening, transcript, startListening, stopListening, hasRecognitionSupport: !!SpeechRecognitionAPI, error };
};
