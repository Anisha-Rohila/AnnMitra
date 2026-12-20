import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DEFAULT_LOCALE, SUPPORTED_LOCALES, SYSTEM_CONFIG_DEFINITIONS } from '@annmitra/shared';
import { apiRequest } from '../../lib/api.js';
import { errorMessage } from '../../lib/errors.js';
import { formatDateTime } from '../../lib/format.js';
import { setPublishedLocales } from '../../i18n/index.js';
import { Button } from '../../components/ui/Button.jsx';
import { CheckboxField, TextField } from '../../components/ui/Field.jsx';
import { Alert, Card, PageHeading, Spinner } from '../../components/ui/Feedback.jsx';
import { LocationPicker } from '../../components/map/LocationPicker.jsx';

const show = (value) =>
  value === null ? null : typeof value === 'object' ? JSON.stringify(value) : String(value);

/** The editor for one value, chosen by the shape of its default. */
function ValueEditor({ settingKey, value, onChange, label }) {
  const { t } = useTranslation();
  const definition = SYSTEM_CONFIG_DEFINITIONS[settingKey];
  if (settingKey === 'pilot.center') {
    return (
      <div>
        <LocationPicker label={label} value={value} onChange={onChange} />
        {value && (
          <Button variant="ghost" className="mt-2" onClick={() => onChange(null)}>
            {t('profile.clearLocation')}
          </Button>
        )}
      </div>
    );
  }
  if (settingKey === 'i18n.publishedLocales') {
    return (
      <fieldset>
        <legend className="font-medium">{label}</legend>
        {SUPPORTED_LOCALES.map((locale) => (
          <CheckboxField
            key={locale}
            label={t(`languages.${locale}`, { lng: 'en' })}
            checked={value.includes(locale)}
            disabled={locale === DEFAULT_LOCALE}
            onChange={(event) =>
              onChange(
                event.target.checked ? [...value, locale] : value.filter((l) => l !== locale),
              )
            }
          />
        ))}
      </fieldset>
    );
  }
  if (typeof definition.default === 'boolean') {
    return (
      <CheckboxField
        label={label}
        checked={value}
        onChange={(event) => onChange(event.target.checked)}
      />
    );
  }
  if (definition.default !== null && typeof definition.default === 'object') {
    return (
      <fieldset>
        <legend className="font-medium">{label}</legend>
        <div className="mt-1 grid grid-cols-2 gap-3 sm:grid-cols-5">
          {Object.keys(definition.default).map((part) => (
            <TextField
              key={part}
              label={part}
              type="number"
              step="any"
              value={value[part]}
              onChange={(event) =>
                onChange({
                  ...value,
                  [part]: event.target.value === '' ? '' : Number(event.target.value),
                })
              }
            />
          ))}
        </div>
      </fieldset>
    );
  }
  if (typeof definition.default === 'string') {
    return (
      <TextField label={label} value={value} onChange={(event) => onChange(event.target.value)} />
    );
  }
  // Numbers, including nullable ones (empty means "not set").
  return (
    <TextField
      label={label}
      type="number"
      step="any"
      value={value ?? ''}
      onChange={(event) => onChange(event.target.value === '' ? null : Number(event.target.value))}
    />
  );
}

function SettingRow({ setting }) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const [value, setValue] = useState(setting.value);
  const [invalid, setInvalid] = useState(false);
  const label = t(`admin.settings.${setting.key}`, { defaultValue: setting.key });
  const save = useMutation({
    mutationFn: (next) =>
      apiRequest(`/admin/config/${encodeURIComponent(setting.key)}`, {
        method: 'PUT',
        body: { value: next },
      }),
    onSuccess: (body) => {
      queryClient.setQueryData(['admin', 'config'], (old) =>
        old?.map((item) => (item.key === setting.key ? body.setting : item)),
      );
      queryClient.invalidateQueries({ queryKey: ['publicConfig'] });
      if (setting.key === 'i18n.publishedLocales') setPublishedLocales(body.setting.value);
    },
  });
  const submit = (event) => {
    event.preventDefault();
    const parsed = SYSTEM_CONFIG_DEFINITIONS[setting.key].schema.safeParse(value);
    setInvalid(!parsed.success);
    if (parsed.success) save.mutate(parsed.data);
  };
  return (
    <li>
      <Card as="form" onSubmit={submit} aria-label={label} className="grid gap-3">
        <div className="flex flex-wrap gap-2 text-sm">
          {setting.provisional && (
            <span className="rounded-full bg-info-bg px-2.5 py-0.5 font-semibold text-primary-800 ring-1 ring-primary/30">
              {t('admin.provisional')}
            </span>
          )}
          <span className="rounded-full bg-panel px-2.5 py-0.5">
            {setting.usedFromPhase > 3
              ? t('admin.usedFrom', { phase: setting.usedFromPhase })
              : t('admin.inUse')}
          </span>
        </div>
        {setting.readOnly ? (
          <p>
            <span className="font-medium">{label}: </span>
            {show(setting.value)} <span className="text-ink-muted">({t('admin.readOnly')})</span>
          </p>
        ) : (
          <>
            <ValueEditor settingKey={setting.key} value={value} onChange={setValue} label={label} />
            <p className="text-sm text-ink-muted">
              {t('admin.defaultValue', { value: show(setting.default) ?? t('admin.notSet') })}
              {setting.updatedAt && ` · ${formatDateTime(setting.updatedAt, i18n.language)}`}
            </p>
            {invalid && <Alert tone="error">{t('validation.CONFIG_VALUE_INVALID')}</Alert>}
            {save.isError && <Alert tone="error">{errorMessage(t, save.error)}</Alert>}
            {save.isSuccess && !invalid && <Alert tone="success">{t('admin.settingSaved')}</Alert>}
            <div>
              <Button type="submit" variant="secondary" loading={save.isPending}>
                {t('common.save')}
              </Button>
            </div>
          </>
        )}
      </Card>
    </li>
  );
}

/** Admin settings (ARCHITECTURE §10, PHASE-3 §5). */
export function SettingsPage() {
  const { t } = useTranslation();
  const settings = useQuery({
    queryKey: ['admin', 'config'],
    queryFn: () => apiRequest('/admin/config').then((body) => body.settings),
  });
  return (
    <div className="max-w-3xl">
      <PageHeading lead={t('admin.settingsLead')}>{t('admin.settingsTitle')}</PageHeading>
      {settings.isPending && <Spinner label={t('app.loading')} />}
      {settings.isError && <Alert tone="error">{errorMessage(t, settings.error)}</Alert>}
      {settings.data && (
        <ul className="grid gap-4">
          {settings.data.map((setting) => (
            <SettingRow key={setting.key} setting={setting} />
          ))}
        </ul>
      )}
    </div>
  );
}
