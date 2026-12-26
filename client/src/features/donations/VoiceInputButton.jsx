import { useEffect, useRef } from 'react';
import { Button } from '../../components/ui/Button.jsx';
import { VOICE_LABELS } from './copy.js';
import { speechRecognitionConstructor, useVoiceInput } from './useVoiceInput.js';

/*
 * The mic for one field (ADR-0015 D8). Rendered only where the browser has Web Speech; the
 * dictated words are appended to the field through `onTranscript` and the form is never
 * submitted (every control here is `type="button"`).
 */

/** @param {{ fieldLabel: string, onTranscript: (text: string) => void }} props */
export function VoiceInputButton({ fieldLabel, onTranscript }) {
  const voice = useVoiceInput({ onTranscript });
  const listening = voice.status === 'listening';
  const containerRef = useRef(null);
  const speakRef = useRef(null);
  const stopRef = useRef(null);
  const wasListening = useRef(listening);

  // The pressed button is replaced (Speak ↔ Stop), so keep keyboard focus on this control
  // instead of losing it to the page. Focus that has moved elsewhere is never taken back.
  useEffect(() => {
    if (wasListening.current === listening) return;
    wasListening.current = listening;
    const active = document.activeElement;
    if (active && active !== document.body && !containerRef.current?.contains(active)) return;
    (listening ? stopRef : speakRef).current?.focus();
  }, [listening]);

  if (!voice.supported) return null;
  const message =
    voice.status === 'error'
      ? VOICE_LABELS.errors[voice.reason]
      : VOICE_LABELS.status[voice.status];
  return (
    <div ref={containerRef} className="mt-1 flex flex-wrap items-center gap-2">
      {listening ? (
        <>
          <Button
            ref={stopRef}
            variant="secondary"
            onClick={voice.stop}
            aria-label={VOICE_LABELS.stop(fieldLabel)}
          >
            {VOICE_LABELS.stopShort}
          </Button>
          <Button
            variant="ghost"
            onClick={voice.cancel}
            aria-label={VOICE_LABELS.cancel(fieldLabel)}
          >
            {VOICE_LABELS.cancelShort}
          </Button>
        </>
      ) : (
        <Button
          ref={speakRef}
          variant="ghost"
          onClick={voice.start}
          aria-label={VOICE_LABELS.start(fieldLabel)}
        >
          <span aria-hidden="true">🎤</span>
          {VOICE_LABELS.startShort}
        </Button>
      )}
      <p
        role="status"
        className={`text-sm ${voice.status === 'error' ? 'text-danger' : 'text-ink-muted'}`}
      >
        {message ?? ''}
      </p>
    </div>
  );
}

/** One notice for the form: the privacy note where dictation exists, else the typing fallback. */
export function VoiceInputNotice() {
  const supported = Boolean(speechRecognitionConstructor());
  return (
    <p className="text-sm text-ink-muted">
      {supported ? VOICE_LABELS.privacy : VOICE_LABELS.unsupported}
    </p>
  );
}
