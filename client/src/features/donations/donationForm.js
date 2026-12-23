import {
  DONATION_VALIDATION_CODES as CODES,
  FOOD_CATEGORIES,
  createDonationSchema,
} from '@annmitra/shared';

/*
 * Pure helpers for the donation form (PHASE-4 §8). Times are entered as IST wall-clock values
 * (`<input type="datetime-local">`) and converted explicitly with the +05:30 offset, so a device
 * set to another time zone cannot shift them (ARCHITECTURE: display in Asia/Kolkata; India has
 * no daylight saving).
 */

export const IST_OFFSET = '+05:30';

/** `2026-12-21T17:30` (IST wall clock) → ISO UTC string; anything else → undefined. */
export function istToIso(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return undefined;
  const date = new Date(`${value}:00${IST_OFFSET}`);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

/** ISO instant → IST wall-clock `YYYY-MM-DDTHH:mm` for a datetime-local input. */
export function isoToIst(iso) {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  return new Date(ms + 330 * 60_000).toISOString().slice(0, 16);
}

export const emptyItem = () => ({
  name: '',
  category: '',
  diet: 'veg',
  quantityValue: '',
  quantityUnit: 'kg',
  allergenStatus: '',
  allergenItems: [],
  ingredientFlags: {},
  packaged: { unopened: false, storedAsLabelled: false },
});

export const emptyForm = () => ({
  items: [emptyItem()],
  servings: '',
  estKg: '',
  storage: '',
  preparedAt: '',
  safeUntil: '',
  pickupStart: '',
  pickupEnd: '',
  address: { line1: '', city: '', state: '', postalCode: '', landmark: '' },
  lat: '',
  lng: '',
  notes: '',
  declarationAccepted: false,
});

const numberOrUndefined = (value) =>
  value === '' || value === null || value === undefined ? undefined : Number(value);
const textOrUndefined = (value) =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined;

function itemToPayload(item) {
  const packaged = item.category === FOOD_CATEGORIES.PACKAGED_SEALED;
  return {
    name: item.name.trim(),
    category: item.category || undefined,
    diet: item.diet,
    quantity: { value: numberOrUndefined(item.quantityValue), unit: item.quantityUnit },
    allergens: {
      status: item.allergenStatus || undefined,
      items: item.allergenStatus === 'declared' ? item.allergenItems : [],
    },
    ingredientFlags: item.ingredientFlags,
    ...(packaged && {
      packaged: {
        useBy: item.packaged.useBy || undefined,
        ...(item.packaged.bestBefore && { bestBefore: item.packaged.bestBefore }),
        labelStorage: item.packaged.labelStorage || undefined,
        batchNumber: textOrUndefined(item.packaged.batchNumber),
        unopened: item.packaged.unopened === true ? true : undefined,
        storedAsLabelled: item.packaged.storedAsLabelled === true ? true : undefined,
      },
    }),
  };
}

/**
 * Build the `POST /donations` `data` object from form state. `declarationVersion` is the
 * approved version from the server; with none, posting stays disabled.
 */
export function toPayload(form, declarationVersion) {
  const allPackaged = form.items.every((i) => i.category === FOOD_CATEGORIES.PACKAGED_SEALED);
  return {
    items: form.items.map(itemToPayload),
    servings: numberOrUndefined(form.servings),
    estKg: numberOrUndefined(form.estKg),
    storage: form.storage || undefined,
    ...(!allPackaged && { preparedAt: istToIso(form.preparedAt) }),
    safeUntil: istToIso(form.safeUntil),
    pickupWindow: { start: istToIso(form.pickupStart), end: istToIso(form.pickupEnd) },
    location: { lat: numberOrUndefined(form.lat), lng: numberOrUndefined(form.lng) },
    address: Object.fromEntries(
      Object.entries(form.address)
        .map(([k, v]) => [k, textOrUndefined(v)])
        .filter(([, v]) => v !== undefined),
    ),
    ...(textOrUndefined(form.notes) && { notes: form.notes.trim() }),
    declaration: { accepted: form.declarationAccepted === true, version: declarationVersion ?? '' },
  };
}

/**
 * Validate with the shared schema. Returns `{ data, errors }` where `errors` maps a dotted path
 * (e.g. `items.0.name`) to its first code. The server repeats every check.
 */
export function validateForm(form, declarationVersion) {
  const result = createDonationSchema.safeParse(toPayload(form, declarationVersion));
  if (result.success) return { data: result.data, errors: {} };
  const errors = {};
  for (const issue of result.error.issues) {
    const path = issue.path.join('.') || 'form';
    errors[path] ??= issue.message;
  }
  return { data: null, errors };
}

/** True when the form differs from an empty one (for the unsaved-changes warning). */
export const isDirty = (form) => JSON.stringify(form) !== JSON.stringify(emptyForm());

export { CODES };
