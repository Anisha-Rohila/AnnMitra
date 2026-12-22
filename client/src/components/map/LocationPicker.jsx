import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { INDIA_BOUNDS } from '@annmitra/shared';
import { Button } from '../ui/Button.jsx';

/** India-wide view when nothing better is known. */
const INDIA_VIEW = { center: [22.5, 79], zoom: 5 };

const round = (value) => Math.round(value * 1e6) / 1e6;
const inIndia = ({ lat, lng }) =>
  lat >= INDIA_BOUNDS.minLat &&
  lat <= INDIA_BOUNDS.maxLat &&
  lng >= INDIA_BOUNDS.minLng &&
  lng <= INDIA_BOUNDS.maxLng;

/**
 * Location picker (PHASE-3 §4): an OpenStreetMap map (Leaflet) where a click places the
 * point, plus latitude and longitude fields and "use my location". The fields are the
 * keyboard and screen-reader path; the map is an enhancement (WCAG 2.1.1, 2.5.7).
 *
 * @param {{ value: { lat: number, lng: number } | null, onChange: (value: object | null) => void,
 *   center?: { lat: number, lng: number } | null, error?: string, label: string, hint?: string,
 *   disabled?: boolean }} props
 */
export function LocationPicker({ value, onChange, center, error, label, hint, disabled = false }) {
  const { t } = useTranslation();
  const id = useId();
  const mapNode = useRef(null);
  const map = useRef(null);
  const marker = useRef(null);
  const leaflet = useRef(null);
  const onChangeRef = useRef(onChange);
  const [locating, setLocating] = useState(false);
  const [geoError, setGeoError] = useState(false);
  const [draft, setDraft] = useState({ lat: value?.lat ?? '', lng: value?.lng ?? '' });
  // When the value changes from outside (map click, geolocation, reset), show it in the fields.
  const [shown, setShown] = useState(value);
  if (shown !== value) {
    setShown(value);
    const fromValue = { lat: value?.lat ?? '', lng: value?.lng ?? '' };
    if (Number(draft.lat) !== value?.lat || Number(draft.lng) !== value?.lng) setDraft(fromValue);
  }

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  // Create the map once. Leaflet is loaded on demand so it never blocks the first paint.
  useEffect(() => {
    let cancelled = false;
    import('leaflet')
      .then(({ default: L }) => {
        if (cancelled || !mapNode.current || map.current) return;
        leaflet.current = L;
        const start = value ?? center;
        const instance = L.map(mapNode.current, {
          center: start ? [start.lat, start.lng] : INDIA_VIEW.center,
          zoom: value ? 15 : center ? 12 : INDIA_VIEW.zoom,
          keyboard: true,
        });
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19,
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
        }).addTo(instance);
        instance.on('click', (event) => {
          if (disabled) return;
          const point = { lat: round(event.latlng.lat), lng: round(event.latlng.lng) };
          if (inIndia(point)) onChangeRef.current(point);
        });
        map.current = instance;
      })
      .catch(() => {
        // Without a map (e.g. tiles or script blocked) the coordinate fields still work.
      });
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
      marker.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep the marker in step with the value.
  useEffect(() => {
    const L = leaflet.current;
    if (!L || !map.current) return;
    if (!value) {
      marker.current?.remove();
      marker.current = null;
      return;
    }
    const latLng = [value.lat, value.lng];
    if (!marker.current) {
      marker.current = L.circleMarker(latLng, {
        radius: 10,
        color: '#9E4316',
        fillColor: '#C2541C',
        fillOpacity: 0.9,
        weight: 3,
      }).addTo(map.current);
    } else {
      marker.current.setLatLng(latLng);
    }
    map.current.panTo(latLng);
  }, [value]);

  const commitDraft = (next) => {
    setDraft(next);
    const lat = Number(next.lat);
    const lng = Number(next.lng);
    if (next.lat === '' && next.lng === '') return;
    if (next.lat !== '' && next.lng !== '' && Number.isFinite(lat) && Number.isFinite(lng)) {
      onChange({ lat, lng });
    }
  };

  const useMyLocation = () => {
    if (!navigator.geolocation) {
      setGeoError(true);
      return;
    }
    setLocating(true);
    setGeoError(false);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLocating(false);
        const point = {
          lat: round(position.coords.latitude),
          lng: round(position.coords.longitude),
        };
        onChange(point);
        map.current?.setView([point.lat, point.lng], 15);
      },
      () => {
        setLocating(false);
        setGeoError(true);
      },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  };

  return (
    <fieldset
      aria-describedby={
        [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined
      }
    >
      <legend className="font-medium">{label}</legend>
      {hint && (
        <p id={`${id}-hint`} className="text-sm text-ink-muted">
          {hint}
        </p>
      )}
      <div
        ref={mapNode}
        role="application"
        aria-label={t('map.label')}
        className="mt-2 h-64 w-full overflow-hidden rounded-xl bg-panel ring-1 ring-line sm:h-80"
      />
      <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <div>
          <label htmlFor={`${id}-lat`} className="block text-sm font-medium">
            {t('map.latitude')}
          </label>
          <input
            id={`${id}-lat`}
            type="number"
            step="any"
            inputMode="decimal"
            disabled={disabled}
            value={draft.lat}
            aria-invalid={error ? true : undefined}
            onChange={(event) => commitDraft({ ...draft, lat: event.target.value })}
            className="mt-1 block min-h-11 w-full rounded-xl border border-line bg-white px-3"
          />
        </div>
        <div>
          <label htmlFor={`${id}-lng`} className="block text-sm font-medium">
            {t('map.longitude')}
          </label>
          <input
            id={`${id}-lng`}
            type="number"
            step="any"
            inputMode="decimal"
            disabled={disabled}
            value={draft.lng}
            aria-invalid={error ? true : undefined}
            onChange={(event) => commitDraft({ ...draft, lng: event.target.value })}
            className="mt-1 block min-h-11 w-full rounded-xl border border-line bg-white px-3"
          />
        </div>
        <Button variant="secondary" onClick={useMyLocation} loading={locating} disabled={disabled}>
          {locating ? t('map.locating') : t('map.useMyLocation')}
        </Button>
      </div>
      <p role="status" className="mt-2 text-sm text-ink-muted">
        {value
          ? t('map.selected', { latitude: value.lat, longitude: value.lng })
          : t('map.noneSelected')}
      </p>
      {geoError && <p className="text-sm text-danger">{t('map.locationDenied')}</p>}
      {error && (
        <p id={`${id}-error`} className="mt-1 text-sm font-medium text-danger">
          {error}
        </p>
      )}
    </fieldset>
  );
}
