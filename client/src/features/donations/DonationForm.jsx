import { useEffect, useId, useRef, useState } from 'react';
import {
  ALLERGENS,
  ALL_FOOD_CATEGORIES,
  ALL_STORAGE_CONDITIONS,
  DONATION_DIETS,
  DONATION_LIMITS,
  FOOD_CATEGORIES,
  INGREDIENT_FLAGS,
  QUANTITY_UNITS,
} from '@annmitra/shared';
import { Button } from '../../components/ui/Button.jsx';
import { CheckboxField, TextAreaField, TextField } from '../../components/ui/Field.jsx';
import { Alert } from '../../components/ui/Feedback.jsx';
import { availablePairs } from './FoodPairSelector.jsx';
import { PackagedLabelFields } from './PackagedLabelFields.jsx';
import { PhotoPicker } from './PhotoPicker.jsx';
import { VoiceInputButton, VoiceInputNotice } from './VoiceInputButton.jsx';
import {
  ALLERGEN_LABELS,
  CATEGORY_LABELS,
  FORM_LABELS,
  LABELS,
  STORAGE_LABELS,
  messageFor,
} from './copy.js';
import { emptyForm, emptyItem, isDirty, validateForm } from './donationForm.js';
import { useSingleFlight } from './useSingleFlight.js';
import { appendDictation } from './useVoiceInput.js';

/*
 * The post-food form (PHASE-4 §8). **Not routed** (pages and API are awaiting approval).
 *
 * - `activeRules` decides which category × storage pairs are selectable; with none, nothing is
 *   (fail closed). Unavailable pairs say "not accepted yet", never "unsafe" (ADR-0015 D15).
 * - `declaration` is `{ version, text }` from the server, or null. No declaration text exists in
 *   the client; while it is null the submit button is disabled and a notice explains why.
 * - `onSubmit(data, photos)` is called only after the shared schema passes. There is no fake
 *   success: the parent shows the server's answer through `serverError`.
 */

const MAX_ITEMS = 20;

function ItemEditor({
  item,
  index,
  storage,
  pairs,
  errors,
  onChange,
  onDictateName,
  onRemove,
  canRemove,
}) {
  const uid = useId();
  const set = (patch) => onChange({ ...item, ...patch });
  const err = (field) => messageFor(errors[`items.${index}.${field}`]);
  const legend = FORM_LABELS.item(index + 1);
  return (
    <fieldset className="space-y-3 rounded-xl border border-line p-4">
      <legend className="px-1 font-semibold text-ink">{legend}</legend>
      <TextField
        label={FORM_LABELS.itemName}
        value={item.name}
        maxLength={DONATION_LIMITS.itemNameMax}
        error={err('name')}
        onChange={(e) => set({ name: e.target.value })}
      />
      <VoiceInputButton
        fieldLabel={`${FORM_LABELS.itemName}, ${legend}`}
        onTranscript={onDictateName}
      />
      <div>
        <label htmlFor={`${uid}-category`} className="block font-medium text-ink">
          {FORM_LABELS.category}
        </label>
        <select
          id={`${uid}-category`}
          className="mt-1 block min-h-11 w-full rounded-xl border border-line bg-white px-3"
          value={item.category}
          aria-invalid={err('category') ? true : undefined}
          aria-describedby={err('category') ? `${uid}-category-error` : undefined}
          onChange={(e) => set({ category: e.target.value })}
        >
          <option value="">{FORM_LABELS.choose}</option>
          {ALL_FOOD_CATEGORIES.map((c) => {
            const available = Boolean(storage) && pairs.has(`${c}|${storage}`);
            return (
              <option key={c} value={c} disabled={!available}>
                {available
                  ? CATEGORY_LABELS[c]
                  : `${CATEGORY_LABELS[c]} — ${LABELS.pairUnavailable}`}
              </option>
            );
          })}
        </select>
        {err('category') && (
          <p id={`${uid}-category-error`} className="mt-1 text-sm text-danger">
            {err('category')}
          </p>
        )}
      </div>
      <fieldset>
        <legend className="font-medium text-ink">{FORM_LABELS.diet}</legend>
        <div className="mt-1 flex gap-4">
          {DONATION_DIETS.map((d) => (
            <label key={d} className="flex min-h-11 items-center gap-2">
              <input
                type="radio"
                name={`${uid}-diet`}
                value={d}
                checked={item.diet === d}
                onChange={() => set({ diet: d })}
              />
              {FORM_LABELS.diets[d]}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid grid-cols-2 gap-3">
        <TextField
          label={FORM_LABELS.quantity}
          type="number"
          inputMode="decimal"
          min="0"
          value={item.quantityValue}
          error={err('quantity.value')}
          onChange={(e) => set({ quantityValue: e.target.value })}
        />
        <div>
          <label htmlFor={`${uid}-unit`} className="block font-medium text-ink">
            {FORM_LABELS.unit}
          </label>
          <select
            id={`${uid}-unit`}
            className="mt-1 block min-h-11 w-full rounded-xl border border-line bg-white px-3"
            value={item.quantityUnit}
            onChange={(e) => set({ quantityUnit: e.target.value })}
          >
            {QUANTITY_UNITS.map((u) => (
              <option key={u} value={u}>
                {FORM_LABELS.units[u]}
              </option>
            ))}
          </select>
        </div>
      </div>
      <fieldset
        aria-describedby={
          err('allergens.status') || err('allergens.items') ? `${uid}-allergens-error` : undefined
        }
      >
        <legend className="font-medium text-ink">{FORM_LABELS.allergens}</legend>
        <div className="mt-1 flex gap-4">
          {['declared', 'none'].map((s) => (
            <label key={s} className="flex min-h-11 items-center gap-2">
              <input
                type="radio"
                name={`${uid}-allergens`}
                value={s}
                checked={item.allergenStatus === s}
                onChange={() => set({ allergenStatus: s, allergenItems: [] })}
              />
              {FORM_LABELS.allergenStatus[s]}
            </label>
          ))}
        </div>
        {item.allergenStatus === 'declared' && (
          <div className="mt-2 grid grid-cols-2 gap-1">
            {ALLERGENS.map((a) => (
              <CheckboxField
                key={a}
                label={ALLERGEN_LABELS[a]}
                checked={item.allergenItems.includes(a)}
                onChange={(e) =>
                  set({
                    allergenItems: e.target.checked
                      ? [...item.allergenItems, a]
                      : item.allergenItems.filter((x) => x !== a),
                  })
                }
              />
            ))}
          </div>
        )}
        {(err('allergens.status') || err('allergens.items')) && (
          <p id={`${uid}-allergens-error`} className="mt-1 text-sm text-danger">
            {err('allergens.status') ?? err('allergens.items')}
          </p>
        )}
      </fieldset>
      <details>
        <summary className="min-h-11 cursor-pointer py-2 font-medium">
          {FORM_LABELS.ingredientFlags}
        </summary>
        <div className="grid gap-2 sm:grid-cols-2">
          {INGREDIENT_FLAGS.map((flag) => (
            <label key={flag} className="flex min-h-11 items-center justify-between gap-2">
              <span>{FORM_LABELS.flags[flag]}</span>
              <select
                value={item.ingredientFlags[flag] ?? ''}
                className="min-h-11 rounded-xl border border-line bg-white px-2"
                onChange={(e) => {
                  const next = { ...item.ingredientFlags };
                  if (e.target.value) next[flag] = e.target.value;
                  else delete next[flag];
                  set({ ingredientFlags: next });
                }}
              >
                <option value="">{FORM_LABELS.notSaid}</option>
                <option value="yes">{FORM_LABELS.yes}</option>
                <option value="no">{FORM_LABELS.no}</option>
                <option value="unknown">{FORM_LABELS.unknown}</option>
              </select>
            </label>
          ))}
        </div>
      </details>
      {item.category === FOOD_CATEGORIES.PACKAGED_SEALED && (
        <PackagedLabelFields
          value={item.packaged}
          onChange={(packaged) => set({ packaged })}
          errors={{
            useBy: messageFor(errors[`items.${index}.packaged.useBy`]),
            labelStorage: messageFor(errors[`items.${index}.packaged.labelStorage`]),
            batchNumber: messageFor(errors[`items.${index}.packaged.batchNumber`]),
            unopened: messageFor(errors[`items.${index}.packaged.unopened`]),
            storedAsLabelled: messageFor(errors[`items.${index}.packaged.storedAsLabelled`]),
          }}
        />
      )}
      {canRemove && (
        <Button type="button" variant="ghost" onClick={onRemove}>
          {FORM_LABELS.removeItem(index + 1)}
        </Button>
      )}
    </fieldset>
  );
}

/** A numbered card of the Post food reference (docs/Warm Saffron Post food@1x.png). */
function FormCard({ title, className = '', delay = 0, children }) {
  return (
    <section
      aria-label={title}
      style={delay ? { animationDelay: `${delay}ms` } : undefined}
      className={`space-y-5 rounded-[1.25rem] border border-line bg-cream p-5 motion-safe:animate-[rise_0.4s_ease-out_backwards] ${className}`}
    >
      <h2 className="font-heading text-xl font-bold text-ink">{title}</h2>
      {children}
    </section>
  );
}

/**
 * The review column. Only donor-entered values are shown: the use-by time is the donor's own,
 * never one AnnMitra derives, and nothing here says the food is checked or safe (ADR-0015).
 */
function ReviewPanel({ form, postingAvailable }) {
  const servings = Number(form.servings);
  const place = [form.address.line1, form.address.city].filter(Boolean).join(', ');
  return (
    <dl className="space-y-4">
      <div className="rounded-2xl bg-success-bg p-4">
        <dt className="text-sm font-medium text-success">{FORM_LABELS.reviewServings}</dt>
        <dd className="mt-1 font-heading text-3xl font-bold text-success">
          {servings > 0 ? FORM_LABELS.reviewPeople(servings) : FORM_LABELS.reviewNotSet}
        </dd>
      </div>
      <div className="rounded-2xl bg-panel/70 p-4">
        <dt className="text-sm font-medium text-primary-800">{FORM_LABELS.reviewUseByTime}</dt>
        <dd className="mt-1 font-heading text-2xl font-bold text-primary-800">
          {form.safeUntil ? form.safeUntil.replace('T', ' ') : FORM_LABELS.reviewNotSet}
        </dd>
        <dd className="mt-1 text-sm text-ink-muted">
          {postingAvailable ? FORM_LABELS.reviewSafeHint : FORM_LABELS.reviewClosed}
        </dd>
      </div>
      <div>
        <dt className="text-sm text-ink-muted">{FORM_LABELS.reviewPickup}</dt>
        <dd className="font-semibold text-ink">{place || FORM_LABELS.reviewNotSet}</dd>
        <dd className="text-sm text-ink-muted">{FORM_LABELS.reviewPrivacy}</dd>
      </div>
    </dl>
  );
}

/**
 * @param {{
 *   activeRules: Array<{ category: string, storage: string }>,
 *   declaration: { version: string, text: string } | null,
 *   onSubmit: (data: object, photos: File[]) => Promise<void> | void,
 *   busy?: boolean,
 *   serverError?: string | null,
 * }} props
 */
export function DonationForm({ activeRules, declaration, onSubmit, busy = false, serverError }) {
  const singleFlight = useSingleFlight();
  const [form, setForm] = useState(emptyForm);
  const [photos, setPhotos] = useState([]);
  const [errors, setErrors] = useState({});
  const [attempt, setAttempt] = useState(0);
  const summaryRef = useRef(null);
  const pairs = availablePairs(activeRules);
  // Closed unless all three hold: an approved declaration, an active rule, and a submit path.
  // Without `onSubmit` (no posting API is wired yet) the form can be filled but never sent.
  const connected = typeof onSubmit === 'function';
  const postingAvailable = Boolean(declaration?.version) && pairs.size > 0 && connected;
  const dirty = isDirty(form) || photos.length > 0;

  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (event) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  // Move focus to the error summary after each failed submit, once it is rendered.
  useEffect(() => {
    if (attempt > 0) summaryRef.current?.focus();
  }, [attempt]);

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const setItem = (index, item) =>
    setForm((f) => ({ ...f, items: f.items.map((it, i) => (i === index ? item : it)) }));
  const err = (path) => messageFor(errors[path]);

  async function submit(event) {
    event.preventDefault();
    // Enter in a field submits the form even when the button is disabled in some browsers:
    // while posting is closed nothing is validated or sent.
    if (!postingAvailable) return;
    const { data, errors: found } = validateForm(form, declaration?.version);
    const photoErrors = photos.length === 0 ? { photos: 'PHOTOS_REQUIRED' } : {};
    const all = { ...found, ...photoErrors };
    setErrors(all);
    if (!data || Object.keys(photoErrors).length > 0) {
      setAttempt((n) => n + 1);
      return;
    }
    // One submission at a time: a second Enter or click before `busy` arrives is ignored.
    await singleFlight(() => onSubmit(data, photos));
  }

  const errorEntries = Object.entries(errors);

  return (
    <form noValidate onSubmit={submit} className="space-y-6" aria-busy={busy || undefined}>
      {!postingAvailable && (
        <Alert tone="info">
          {!declaration?.version
            ? messageFor('DECLARATION_VERSION_INVALID')
            : pairs.size === 0
              ? FORM_LABELS.noRules
              : FORM_LABELS.notConnected}
        </Alert>
      )}
      {errorEntries.length > 0 && (
        <div ref={summaryRef} tabIndex={-1} role="alert" className="rounded-xl bg-danger-bg p-4">
          <p className="font-semibold text-danger">{FORM_LABELS.fixErrors(errorEntries.length)}</p>
          <ul className="mt-1 list-disc pl-5 text-sm text-danger">
            {errorEntries.map(([path, code]) => (
              <li key={path}>{messageFor(code)}</li>
            ))}
          </ul>
        </div>
      )}
      {serverError && <Alert tone="error">{serverError}</Alert>}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        <div className="min-w-0 space-y-5">
          <FormCard title={FORM_LABELS.sectionItems}>
            <PhotoPicker value={photos} onChange={setPhotos} error={err('photos')} />
            <VoiceInputNotice />
            {form.items.map((item, index) => (
              <ItemEditor
                // Items have no stable id before posting; the index is the identity.

                key={index}
                item={item}
                index={index}
                storage={form.storage}
                pairs={pairs}
                errors={errors}
                canRemove={form.items.length > 1}
                onChange={(next) => setItem(index, next)}
                onDictateName={(text) =>
                  setForm((f) => ({
                    ...f,
                    items: f.items.map((it, i) =>
                      i === index ? { ...it, name: appendDictation(it.name, text) } : it,
                    ),
                  }))
                }
                onRemove={() => set({ items: form.items.filter((_, i) => i !== index) })}
              />
            ))}
            <Button
              type="button"
              variant="secondary"
              disabled={form.items.length >= MAX_ITEMS}
              onClick={() => set({ items: [...form.items, emptyItem()] })}
            >
              {FORM_LABELS.addItem}
            </Button>
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField
                label={FORM_LABELS.servings}
                type="number"
                inputMode="numeric"
                min="1"
                value={form.servings}
                error={err('servings')}
                onChange={(e) => set({ servings: e.target.value })}
              />
              <TextField
                label={FORM_LABELS.estKg}
                type="number"
                inputMode="decimal"
                min="0"
                value={form.estKg}
                error={err('estKg')}
                onChange={(e) => set({ estKg: e.target.value })}
              />
            </div>
          </FormCard>
          <FormCard title={FORM_LABELS.sectionSafety} delay={80}>
            <fieldset aria-describedby={err('storage') ? 'donation-storage-error' : undefined}>
              <legend className="font-semibold text-ink">{FORM_LABELS.storage}</legend>
              <div className="mt-1 flex flex-wrap gap-2">
                {ALL_STORAGE_CONDITIONS.map((s) => (
                  <label
                    key={s}
                    className="flex min-h-11 items-center gap-2 rounded-xl border border-line px-3"
                  >
                    <input
                      type="radio"
                      name="donation-storage"
                      value={s}
                      checked={form.storage === s}
                      onChange={() => set({ storage: s })}
                    />
                    {STORAGE_LABELS[s]}
                  </label>
                ))}
              </div>
              {err('storage') && (
                <p id="donation-storage-error" className="mt-1 text-sm text-danger">
                  {err('storage')}
                </p>
              )}
            </fieldset>
            <div className="grid gap-3 sm:grid-cols-2">
              {form.items.some(
                (i) => i.category && i.category !== FOOD_CATEGORIES.PACKAGED_SEALED,
              ) && (
                <TextField
                  label={FORM_LABELS.preparedAt}
                  type="datetime-local"
                  value={form.preparedAt}
                  error={err('preparedAt')}
                  onChange={(e) => set({ preparedAt: e.target.value })}
                />
              )}
              <TextField
                label={LABELS.safeUntil}
                hint={FORM_LABELS.istHint}
                type="datetime-local"
                value={form.safeUntil}
                error={err('safeUntil')}
                onChange={(e) => set({ safeUntil: e.target.value })}
              />
              <TextField
                label={FORM_LABELS.pickupStart}
                type="datetime-local"
                value={form.pickupStart}
                error={err('pickupWindow.start') ?? err('pickupWindow')}
                onChange={(e) => set({ pickupStart: e.target.value })}
              />
              <TextField
                label={FORM_LABELS.pickupEnd}
                type="datetime-local"
                value={form.pickupEnd}
                error={err('pickupWindow.end')}
                onChange={(e) => set({ pickupEnd: e.target.value })}
              />
            </div>
          </FormCard>
          <FormCard title={FORM_LABELS.sectionPickup} delay={160}>
            <fieldset className="space-y-3">
              <legend className="font-semibold text-ink">{FORM_LABELS.address}</legend>
              {['line1', 'landmark', 'city', 'state', 'postalCode'].map((field) => (
                <div key={field}>
                  <TextField
                    label={FORM_LABELS.addressFields[field]}
                    optional={field === 'landmark'}
                    value={form.address[field]}
                    error={err(`address.${field}`)}
                    onChange={(e) => set({ address: { ...form.address, [field]: e.target.value } })}
                  />
                  {field === 'landmark' && (
                    <VoiceInputButton
                      fieldLabel={FORM_LABELS.addressFields.landmark}
                      onTranscript={(text) =>
                        setForm((f) => ({
                          ...f,
                          address: {
                            ...f.address,
                            landmark: appendDictation(f.address.landmark, text),
                          },
                        }))
                      }
                    />
                  )}
                </div>
              ))}
              <div className="grid grid-cols-2 gap-3">
                <TextField
                  label={FORM_LABELS.lat}
                  inputMode="decimal"
                  value={form.lat}
                  error={err('location.lat') ?? err('location')}
                  onChange={(e) => set({ lat: e.target.value })}
                />
                <TextField
                  label={FORM_LABELS.lng}
                  inputMode="decimal"
                  value={form.lng}
                  error={err('location.lng')}
                  onChange={(e) => set({ lng: e.target.value })}
                />
              </div>
            </fieldset>
            <TextAreaField
              label={FORM_LABELS.notes}
              maxLength={DONATION_LIMITS.notesMax}
              value={form.notes}
              error={err('notes')}
              onChange={(e) => set({ notes: e.target.value })}
            />
            <VoiceInputButton
              fieldLabel={FORM_LABELS.notes}
              onTranscript={(text) =>
                setForm((f) => ({ ...f, notes: appendDictation(f.notes, text) }))
              }
            />
          </FormCard>
        </div>
        <FormCard title={FORM_LABELS.sectionReview} delay={120} className="lg:sticky lg:top-6">
          <ReviewPanel form={form} postingAvailable={postingAvailable} />
          {declaration?.version && (
            <section className="rounded-xl border border-line p-4">
              <p className="whitespace-pre-line text-ink">{declaration.text}</p>
              <CheckboxField
                label={FORM_LABELS.acceptDeclaration}
                checked={form.declarationAccepted}
                error={err('declaration.accepted')}
                onChange={(e) => set({ declarationAccepted: e.target.checked })}
              />
            </section>
          )}
          <p className="text-sm text-ink-muted">{LABELS.disclaimer}</p>
          <Button
            type="submit"
            disabled={!postingAvailable || busy}
            loading={busy}
            className="min-h-13 w-full rounded-2xl text-lg"
          >
            {FORM_LABELS.post}
          </Button>
        </FormCard>
      </div>
    </form>
  );
}
