import { useCallback, useEffect, useRef, useState } from 'react';
import i18n from '../../i18n/index.js';

/*
 * Per-field dictation with the browser's Web Speech API (ADR-0015 D8).
 *
 * - Feature-detected: without `SpeechRecognition` / `webkitSpeechRecognition` the hook reports
 *   `supported: false` and the caller renders no mic.
 * - Recognition starts only from `start()`, which callers bind to an explicit click.
 * - One session at a time across the page: starting a field cancels any other field's session.
 * - Every handler checks that its session is still current, so a late event from a stopped,
 *   cancelled or unmounted session never reaches the form.
 * - The transcript is handed to `onTranscript`; the hook never fills or submits the form itself.
 */

/** Recognition language for each app locale (the active published locale, ADR-0009). */
const RECOGNITION_LANG = Object.freeze({ en: 'en-IN', hi: 'hi-IN', pa: 'pa-IN' });

/** @param {string | undefined} locale */
export const recognitionLang = (locale) => RECOGNITION_LANG[locale] ?? RECOGNITION_LANG.en;

/** The Web Speech constructor, or null when the browser has none. */
export function speechRecognitionConstructor(
  win = typeof window === 'undefined' ? undefined : window,
) {
  return win?.SpeechRecognition ?? win?.webkitSpeechRecognition ?? null;
}

/** Web Speech error codes mapped to the reasons the UI explains. */
const ERROR_REASONS = Object.freeze({
  'not-allowed': 'denied',
  'service-not-allowed': 'denied',
  'audio-capture': 'noMicrophone',
  'no-speech': 'noSpeech',
  network: 'network',
  'language-not-supported': 'language',
});

// The current session's cancel function, shared by every field so two never record at once.
let cancelActiveSession = null;

/**
 * @param {{ onTranscript: (text: string) => void }} options
 * @returns {{
 *   supported: boolean,
 *   status: 'idle' | 'listening' | 'done' | 'cancelled' | 'error',
 *   reason: string | null,
 *   start: () => void,
 *   stop: () => void,
 *   cancel: () => void,
 * }}
 */
export function useVoiceInput({ onTranscript }) {
  const [Recognition] = useState(speechRecognitionConstructor);
  const [state, setState] = useState({ status: 'idle', reason: null });
  const sessionRef = useRef(null);
  const onTranscriptRef = useRef(onTranscript);

  useEffect(() => {
    onTranscriptRef.current = onTranscript;
  });

  /** Detach and forget a session without touching component state. */
  const release = useCallback((session) => {
    const { recognition } = session;
    recognition.onresult = null;
    recognition.onerror = null;
    recognition.onend = null;
    if (sessionRef.current === session) sessionRef.current = null;
    if (cancelActiveSession === session.cancel) cancelActiveSession = null;
  }, []);

  const finish = useCallback(
    (session) => {
      if (sessionRef.current !== session) return;
      release(session);
      const text = session.text.trim();
      if (session.cancelled) {
        setState({ status: 'cancelled', reason: null });
      } else if (text) {
        onTranscriptRef.current(text);
        setState({ status: 'done', reason: null });
      } else if (session.error) {
        setState({ status: 'error', reason: ERROR_REASONS[session.error] ?? 'failed' });
      } else {
        // Ended with no words: after the user's stop, nothing was heard; otherwise the
        // browser ended recognition on its own.
        setState({ status: 'error', reason: session.stopRequested ? 'noSpeech' : 'ended' });
      }
    },
    [release],
  );

  const start = useCallback(() => {
    if (!Recognition || sessionRef.current) return;
    cancelActiveSession?.();
    let recognition;
    try {
      recognition = new Recognition();
    } catch {
      setState({ status: 'error', reason: 'failed' });
      return;
    }
    const session = { recognition, text: '', error: null, cancelled: false, stopRequested: false };
    session.cancel = () => {
      session.cancelled = true;
      try {
        recognition.abort();
      } catch {
        // Already ended; nothing to abort.
      }
      finish(session);
    };
    recognition.lang = recognitionLang(i18n.language);
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.onresult = (event) => {
      if (sessionRef.current !== session || session.cancelled) return;
      for (let i = event.resultIndex ?? 0; i < event.results.length; i += 1) {
        const result = event.results[i];
        if (result.isFinal) session.text += `${result[0]?.transcript ?? ''} `;
      }
    };
    recognition.onerror = (event) => {
      if (sessionRef.current !== session) return;
      session.error = event.error;
    };
    recognition.onend = () => finish(session);

    sessionRef.current = session;
    cancelActiveSession = session.cancel;
    try {
      recognition.start();
    } catch {
      release(session);
      setState({ status: 'error', reason: 'failed' });
      return;
    }
    setState({ status: 'listening', reason: null });
  }, [Recognition, finish, release]);

  /** Stop listening and keep what was heard (the browser then sends the final result). */
  const stop = useCallback(() => {
    const session = sessionRef.current;
    if (!session) return;
    session.stopRequested = true;
    try {
      session.recognition.stop();
    } catch {
      finish(session);
    }
  }, [finish]);

  /** Stop listening and discard what was heard. */
  const cancel = useCallback(() => {
    sessionRef.current?.cancel();
  }, []);

  // Unmount: abort the session and drop its handlers, without setting state.
  useEffect(
    () => () => {
      const session = sessionRef.current;
      if (!session) return;
      session.cancelled = true;
      release(session);
      try {
        session.recognition.abort();
      } catch {
        // Already ended.
      }
    },
    [release],
  );

  return { supported: Boolean(Recognition), ...state, start, stop, cancel };
}

/** Appends dictated text to a field's value, separated by one space; never replaces it. */
export function appendDictation(value, text) {
  const existing = (value ?? '').trimEnd();
  return existing ? `${existing} ${text}` : text;
}
