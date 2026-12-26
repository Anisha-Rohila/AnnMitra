import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DONATION_LIMITS } from '@annmitra/shared';
import i18n from '../../i18n/index.js';
import { axeViolations } from '../../test/axe.js';
import { DonationForm } from './DonationForm.jsx';
import { FORM_LABELS, VOICE_LABELS } from './copy.js';
import { emptyForm, validateForm } from './donationForm.js';
import { appendDictation, recognitionLang, speechRecognitionConstructor } from './useVoiceInput.js';

/*
 * D8 voice input with a fake Web Speech API: no microphone or speech service is used. The fake
 * records calls and lets each test drive the browser's events (result, error, end).
 */
class FakeRecognition {
  static instances = [];

  constructor() {
    FakeRecognition.instances.push(this);
    this.onresult = null;
    this.onerror = null;
    this.onend = null;
    this.start = vi.fn();
    this.stop = vi.fn();
    this.abort = vi.fn();
  }

  say(text) {
    const result = Object.assign([{ transcript: text }], { isFinal: true });
    act(() => this.onresult?.({ resultIndex: 0, results: [result] }));
  }

  fail(error) {
    act(() => this.onerror?.({ error }));
  }

  end() {
    act(() => this.onend?.());
  }
}

const FIXTURE_RULES = [{ category: 'packaged_sealed', storage: 'room_temperature' }];
const FIXTURE_DECLARATION = { version: 'fixture-v1', text: 'Fixture declaration text.' };

const nameLabel = `${FORM_LABELS.itemName}, ${FORM_LABELS.item(1)}`;
const speak = (field) => screen.getByRole('button', { name: VOICE_LABELS.start(field) });
const notesField = () => screen.getByLabelText(FORM_LABELS.notes);
const landmarkField = () =>
  screen.getByLabelText(new RegExp(`^${FORM_LABELS.addressFields.landmark}`));
const nameField = () => screen.getByLabelText(FORM_LABELS.itemName);
const latest = () => FakeRecognition.instances.at(-1);

function renderForm(props = {}) {
  return render(
    <DonationForm activeRules={FIXTURE_RULES} declaration={FIXTURE_DECLARATION} {...props} />,
  );
}

beforeEach(() => {
  FakeRecognition.instances = [];
  window.SpeechRecognition = FakeRecognition;
});

afterEach(() => {
  delete window.SpeechRecognition;
  delete window.webkitSpeechRecognition;
});

describe('voice input support detection (D8)', () => {
  it('finds the standard or the prefixed constructor, and nothing otherwise', () => {
    const Standard = function Standard() {};
    const Prefixed = function Prefixed() {};
    expect(speechRecognitionConstructor({ SpeechRecognition: Standard })).toBe(Standard);
    expect(speechRecognitionConstructor({ webkitSpeechRecognition: Prefixed })).toBe(Prefixed);
    expect(speechRecognitionConstructor({})).toBeNull();
    expect(speechRecognitionConstructor(null)).toBeNull();
  });

  it('shows a mic for item name, landmark and notes only, with the privacy notice', async () => {
    const { container } = renderForm();
    expect(speak(nameLabel)).toBeInTheDocument();
    expect(speak(FORM_LABELS.addressFields.landmark)).toBeInTheDocument();
    expect(speak(FORM_LABELS.notes)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Speak into / })).toHaveLength(3);
    expect(screen.getByText(VOICE_LABELS.privacy)).toBeInTheDocument();
    expect(screen.queryByText(VOICE_LABELS.unsupported)).not.toBeInTheDocument();
    expect(await axeViolations(container)).toEqual([]);
  });

  it('renders the prefixed (webkit) API the same way', () => {
    delete window.SpeechRecognition;
    window.webkitSpeechRecognition = FakeRecognition;
    renderForm();
    expect(screen.getAllByRole('button', { name: /^Speak into / })).toHaveLength(3);
  });

  it('without the API: no mic, a typing fallback, and manual entry works', async () => {
    delete window.SpeechRecognition;
    renderForm();
    expect(screen.queryAllByRole('button', { name: /^Speak into / })).toHaveLength(0);
    expect(screen.getByText(VOICE_LABELS.unsupported)).toBeInTheDocument();
    expect(screen.queryByText(VOICE_LABELS.privacy)).not.toBeInTheDocument();
    await userEvent.type(notesField(), 'Typed by hand');
    expect(notesField()).toHaveValue('Typed by hand');
  });
});

describe('starting and transcripts (D8)', () => {
  it('never records on render: no recognition exists until the mic is clicked', () => {
    renderForm();
    expect(FakeRecognition.instances).toHaveLength(0);
  });

  it('starts one recognition on click, in the active locale, and announces listening', async () => {
    renderForm();
    await userEvent.click(speak(FORM_LABELS.notes));
    expect(FakeRecognition.instances).toHaveLength(1);
    expect(latest().start).toHaveBeenCalledTimes(1);
    expect(latest().lang).toBe('en-IN');
    expect(latest().continuous).toBe(false);
    expect(latest().interimResults).toBe(false);
    expect(screen.getByText(VOICE_LABELS.status.listening)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: VOICE_LABELS.stop(FORM_LABELS.notes) }),
    ).toBeInTheDocument();
  });

  it('maps the app locales to Indian recognition languages, defaulting to English', async () => {
    expect(recognitionLang('en')).toBe('en-IN');
    expect(recognitionLang('hi')).toBe('hi-IN');
    expect(recognitionLang('pa')).toBe('pa-IN');
    expect(recognitionLang('fr')).toBe('en-IN');
    renderForm();
    await act(() => i18n.changeLanguage('hi'));
    try {
      await userEvent.click(speak(FORM_LABELS.notes));
      expect(latest().lang).toBe('hi-IN');
    } finally {
      await act(() => i18n.changeLanguage('en'));
    }
  });

  it('puts the transcript in the intended field and leaves the others alone', async () => {
    renderForm();
    await userEvent.click(speak(FORM_LABELS.addressFields.landmark));
    latest().say('near the temple');
    latest().end();
    expect(landmarkField()).toHaveValue('near the temple');
    expect(notesField()).toHaveValue('');
    expect(nameField()).toHaveValue('');
    expect(screen.getByText(VOICE_LABELS.status.done)).toBeInTheDocument();
  });

  it('appends to existing text, and the field stays editable after dictation', async () => {
    renderForm();
    await userEvent.type(notesField(), 'Ring the bell');
    await userEvent.click(speak(FORM_LABELS.notes));
    latest().say('then wait at the gate');
    latest().end();
    expect(notesField()).toHaveValue('Ring the bell then wait at the gate');
    await userEvent.type(notesField(), '.');
    expect(notesField()).toHaveValue('Ring the bell then wait at the gate.');
    await userEvent.clear(notesField());
    await userEvent.type(notesField(), 'Rewritten');
    expect(notesField()).toHaveValue('Rewritten');
  });

  it('keeps text typed while listening and adds the words after it', async () => {
    renderForm();
    await userEvent.click(speak(nameLabel));
    await userEvent.type(nameField(), 'Rice');
    latest().say('and dal');
    latest().end();
    expect(nameField()).toHaveValue('Rice and dal');
  });

  it('fills an item name from dictation', async () => {
    renderForm();
    await userEvent.click(speak(nameLabel));
    latest().say('Vegetable biryani');
    latest().end();
    expect(nameField()).toHaveValue('Vegetable biryani');
  });
});

describe('errors, stop and cancel (D8)', () => {
  async function listenToNotes() {
    renderForm();
    await userEvent.type(notesField(), 'Kept');
    await userEvent.click(speak(FORM_LABELS.notes));
    return latest();
  }

  it.each([
    ['not-allowed', 'denied'],
    ['service-not-allowed', 'denied'],
    ['audio-capture', 'noMicrophone'],
    ['no-speech', 'noSpeech'],
    ['network', 'network'],
    ['language-not-supported', 'language'],
    ['something-new', 'failed'],
  ])('error %s: explains it, keeps the field, and offers the mic again', async (code, reason) => {
    const recognition = await listenToNotes();
    recognition.fail(code);
    recognition.end();
    expect(screen.getByText(VOICE_LABELS.errors[reason])).toBeInTheDocument();
    expect(notesField()).toHaveValue('Kept');
    expect(speak(FORM_LABELS.notes)).toBeEnabled();
  });

  it('a start the browser refuses (it throws) is reported, not left listening', async () => {
    window.SpeechRecognition = class extends FakeRecognition {
      constructor() {
        super();
        this.start = vi.fn(() => {
          throw new Error('InvalidStateError');
        });
      }
    };
    renderForm();
    await userEvent.click(speak(FORM_LABELS.notes));
    expect(screen.getByText(VOICE_LABELS.errors.failed)).toBeInTheDocument();
    expect(speak(FORM_LABELS.notes)).toBeInTheDocument();
  });

  it('stop keeps what was heard: the final result arrives after stop()', async () => {
    const recognition = await listenToNotes();
    await userEvent.click(
      screen.getByRole('button', { name: VOICE_LABELS.stop(FORM_LABELS.notes) }),
    );
    expect(recognition.stop).toHaveBeenCalledTimes(1);
    recognition.say('two boxes');
    recognition.end();
    expect(notesField()).toHaveValue('Kept two boxes');
  });

  it('stop with nothing heard reports an empty result and changes nothing', async () => {
    const recognition = await listenToNotes();
    await userEvent.click(
      screen.getByRole('button', { name: VOICE_LABELS.stop(FORM_LABELS.notes) }),
    );
    recognition.end();
    expect(screen.getByText(VOICE_LABELS.errors.noSpeech)).toBeInTheDocument();
    expect(notesField()).toHaveValue('Kept');
  });

  it('a blank transcript adds nothing', async () => {
    const recognition = await listenToNotes();
    recognition.say('   ');
    recognition.end();
    expect(notesField()).toHaveValue('Kept');
    expect(screen.getByText(VOICE_LABELS.errors.ended)).toBeInTheDocument();
  });

  it('cancel aborts, discards the words and ignores late events', async () => {
    const recognition = await listenToNotes();
    recognition.say('discard me');
    await userEvent.click(
      screen.getByRole('button', { name: VOICE_LABELS.cancel(FORM_LABELS.notes) }),
    );
    expect(recognition.abort).toHaveBeenCalledTimes(1);
    expect(screen.getByText(VOICE_LABELS.status.cancelled)).toBeInTheDocument();
    expect(recognition.onresult).toBeNull();
    expect(recognition.onend).toBeNull();
    expect(notesField()).toHaveValue('Kept');
  });

  it('an end the user did not ask for is reported and changes nothing', async () => {
    const recognition = await listenToNotes();
    recognition.end();
    expect(screen.getByText(VOICE_LABELS.errors.ended)).toBeInTheDocument();
    expect(notesField()).toHaveValue('Kept');
    expect(speak(FORM_LABELS.notes)).toBeInTheDocument();
  });

  it('only one session at a time: starting another field cancels the first', async () => {
    renderForm();
    await userEvent.click(speak(FORM_LABELS.notes));
    const first = latest();
    await userEvent.click(speak(FORM_LABELS.addressFields.landmark));
    const second = latest();
    expect(first.abort).toHaveBeenCalledTimes(1);
    expect(first.onresult).toBeNull();
    first.say('stale words');
    second.say('by the well');
    second.end();
    expect(notesField()).toHaveValue('');
    expect(landmarkField()).toHaveValue('by the well');
    expect(screen.queryAllByRole('button', { name: /^Stop and keep/ })).toHaveLength(0);
  });

  it('unmount aborts the recognition and detaches its handlers', async () => {
    const { unmount } = renderForm();
    await userEvent.click(speak(FORM_LABELS.notes));
    const recognition = latest();
    unmount();
    expect(recognition.abort).toHaveBeenCalledTimes(1);
    expect(recognition.onresult).toBeNull();
    expect(recognition.onerror).toBeNull();
    expect(recognition.onend).toBeNull();
  });
});

describe('dictation and the closed form (D8)', () => {
  it('never submits: Post stays disabled without a submit path, and no onSubmit runs', async () => {
    const onSubmit = vi.fn();
    renderForm();
    await userEvent.click(speak(FORM_LABELS.notes));
    latest().say('please collect before six');
    latest().end();
    expect(screen.getByRole('button', { name: FORM_LABELS.post })).toBeDisabled();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(
      screen.getAllByRole('button', { name: /^Speak into / }).every((b) => b.type === 'button'),
    ).toBe(true);
  });

  it('dictated text is validated by the same schema as typed text', () => {
    const tooLong = appendDictation('Start', 'x'.repeat(DONATION_LIMITS.notesMax));
    const typed = validateForm({ ...emptyForm(), notes: tooLong }, 'fixture-v1').errors;
    const short = validateForm(
      { ...emptyForm(), notes: appendDictation('', 'short') },
      'fixture-v1',
    ).errors;
    expect(typed.notes).toBeDefined();
    expect(short.notes).toBeUndefined();
  });

  it('appendDictation joins with one space and never replaces', () => {
    expect(appendDictation('', 'word')).toBe('word');
    expect(appendDictation(undefined, 'word')).toBe('word');
    expect(appendDictation('Kept  ', 'word')).toBe('Kept word');
  });
});

describe('voice input keyboard focus (D8)', () => {
  it('keeps focus on the control when Speak and Stop swap, by keyboard alone', async () => {
    const user = userEvent.setup();
    renderForm();
    speak(FORM_LABELS.notes).focus();
    await user.keyboard('{Enter}');
    const stop = screen.getByRole('button', { name: VOICE_LABELS.stop(FORM_LABELS.notes) });
    expect(stop).toHaveFocus();
    await user.keyboard('{Enter}');
    latest().say('by keyboard');
    latest().end();
    expect(speak(FORM_LABELS.notes)).toHaveFocus();
    expect(notesField()).toHaveValue('by keyboard');
  });

  it('does not take focus back from a field the user moved to while listening', async () => {
    const user = userEvent.setup();
    renderForm();
    await user.click(speak(FORM_LABELS.notes));
    await user.click(notesField());
    latest().end();
    expect(notesField()).toHaveFocus();
  });

  it('every visible word is part of its button name (label in name)', async () => {
    renderForm();
    for (const button of screen.getAllByRole('button', { name: /^Speak into / })) {
      expect(button.getAttribute('aria-label')).toContain(
        button.textContent.replace('🎤', '').trim(),
      );
    }
    await userEvent.click(speak(FORM_LABELS.notes));
    for (const name of [VOICE_LABELS.stop, VOICE_LABELS.cancel]) {
      const button = screen.getByRole('button', { name: name(FORM_LABELS.notes) });
      expect(button.getAttribute('aria-label')).toContain(
        button.textContent.replace('🎤', '').trim(),
      );
    }
  });
});
