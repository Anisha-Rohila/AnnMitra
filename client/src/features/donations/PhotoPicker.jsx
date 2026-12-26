import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { DONATION_PHOTO_LIMITS } from '@annmitra/shared';
import { LABELS, messageFor } from './copy.js';

export const CLIENT_PHOTO_LIMITS = DONATION_PHOTO_LIMITS;

/**
 * A first check on the device, for quick feedback only. `File.type` and names are supplied by
 * the browser and can be wrong; the server checks the bytes (photoValidation.js) and decides.
 * @param {File[]} current
 * @param {File[]} added
 * @returns {{ files: File[], code: string | null }}
 */
export function addPhotos(current, added) {
  let code = null;
  const files = [...current];
  for (const file of added) {
    if (/heic|heif/i.test(file.type) || /\.(heic|heif)$/i.test(file.name)) {
      code = 'PHOTO_HEIC_NOT_SUPPORTED';
    } else if (file.type !== 'image/jpeg' && file.type !== 'image/png') {
      code = 'FILE_TYPE_NOT_ALLOWED';
    } else if (file.size > CLIENT_PHOTO_LIMITS.maxBytes) {
      code = 'FILE_TOO_LARGE';
    } else if (files.length >= CLIENT_PHOTO_LIMITS.maxFiles) {
      code = 'PHOTO_LIMIT';
    } else {
      files.push(file);
    }
  }
  return { files, code };
}

/**
 * Photo selection with local previews. Nothing is uploaded here; previews use object URLs that
 * are revoked when a photo is removed or the component unmounts.
 *
 * @param {{ value: File[], onChange: (files: File[]) => void, error?: string }} props
 */
export function PhotoPicker({ value, onChange, error }) {
  const id = useId();
  const inputRef = useRef(null);
  const [localCode, setLocalCode] = useState(null);
  // Object URLs are created during render (memoised per `value`) and revoked when `value`
  // changes or the picker unmounts.
  const previews = useMemo(() => value.map((file) => URL.createObjectURL(file)), [value]);
  useEffect(() => () => previews.forEach((url) => URL.revokeObjectURL(url)), [previews]);

  // A device-side refusal is about the files just chosen, so it wins over an older form error,
  // and it is announced (focus stays on the file input, so nothing else would say why).
  const shown = localCode ? messageFor(localCode) : (error ?? null);

  const full = value.length >= DONATION_PHOTO_LIMITS.maxFiles;
  return (
    <div>
      <p id={`${id}-label`} className="font-medium text-ink">
        {LABELS.photos}
      </p>
      <ul className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {value.map((file, index) => (
          <li key={`${file.name}-${file.lastModified}-${index}`}>
            {previews[index] && (
              <img
                src={previews[index]}
                alt={LABELS.photoPreview(index + 1)}
                className="aspect-[4/3] w-full rounded-2xl bg-panel object-cover motion-safe:animate-[rise_0.3s_ease-out]"
              />
            )}
            <button
              type="button"
              className="mt-2 min-h-11 w-full rounded-xl border border-line bg-white text-sm font-medium hover:bg-panel"
              onClick={() => {
                setLocalCode(null);
                onChange(value.filter((_, i) => i !== index));
                // This button is about to disappear: keep keyboard focus in the picker.
                inputRef.current?.focus();
              }}
            >
              {LABELS.removePhoto(index + 1)}
            </button>
          </li>
        ))}
        <li className={full ? 'hidden' : undefined}>
          {/* The real file input stays focusable (visually hidden); the dashed tile is its label. */}
          <input
            ref={inputRef}
            id={id}
            type="file"
            accept="image/jpeg,image/png"
            multiple
            aria-labelledby={`${id}-label`}
            aria-invalid={shown ? true : undefined}
            aria-describedby={shown ? `${id}-error` : undefined}
            className="peer sr-only"
            onChange={(event) => {
              const { files, code } = addPhotos(value, [...(event.target.files ?? [])]);
              setLocalCode(code);
              onChange(files);
              event.target.value = '';
            }}
          />
          <label
            htmlFor={id}
            aria-hidden="true"
            className="flex aspect-[4/3] w-full cursor-pointer items-center justify-center rounded-2xl border-2 border-dashed border-primary/40 font-semibold text-primary-700 transition-colors hover:bg-panel/60 peer-focus-visible:outline-3 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary-700"
          >
            {LABELS.addPhoto}
          </label>
        </li>
      </ul>
      {shown && (
        <p
          id={`${id}-error`}
          role={localCode ? 'alert' : undefined}
          className="mt-2 text-sm font-medium text-danger"
        >
          {shown}
        </p>
      )}
    </div>
  );
}
