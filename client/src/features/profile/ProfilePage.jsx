import { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { ROLES, updateProfileSchema } from '@annmitra/shared';
import { apiRequest } from '../../lib/api.js';
import { applyFieldErrors, errorMessage, fieldErrorText } from '../../lib/errors.js';
import { useProfile } from '../../lib/queries.js';
import { parseInto } from '../../lib/zodForm.js';
import { usePublicConfig } from '../../app/publicConfig.js';
import { changeLanguage, selectableLocales } from '../../i18n/index.js';
import { setUser } from '../../stores/authStore.js';
import { Button } from '../../components/ui/Button.jsx';
import { SelectField, TextField } from '../../components/ui/Field.jsx';
import { Alert, Card, PageHeading, Spinner } from '../../components/ui/Feedback.jsx';
import { LocationPicker } from '../../components/map/LocationPicker.jsx';

const fromProfile = (profile) => ({
  name: profile.name,
  phone: profile.phone,
  language: profile.language,
  location: profile.location,
  vehicleCapacityKg: profile.vehicleCapacityKg ?? '',
});

function ProfileForm({ profile }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const config = usePublicConfig();
  const [saved, setSaved] = useState(false);
  const [formError, setFormError] = useState(null);
  const form = useForm({ defaultValues: fromProfile(profile) });
  const {
    register,
    control,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isSubmitting, dirtyFields },
  } = form;
  const isVolunteer = profile.role === ROLES.VOLUNTEER;

  useEffect(() => reset(fromProfile(profile)), [profile, reset]);

  const onSubmit = handleSubmit(async (values) => {
    setSaved(false);
    setFormError(null);
    const changed = {};
    for (const key of Object.keys(dirtyFields)) {
      if (key === 'vehicleCapacityKg') {
        changed[key] = values[key] === '' ? null : Number(values[key]);
      } else changed[key] = values[key];
    }
    if (Object.keys(changed).length === 0) return setSaved(true);
    const body = parseInto(updateProfileSchema, changed, setError);
    if (!body) return;
    try {
      const result = await apiRequest('/users/me', { method: 'PATCH', body });
      queryClient.setQueryData(['me'], result.profile);
      setUser(result.profile);
      if (body.language) changeLanguage(body.language);
      reset(fromProfile(result.profile));
      setSaved(true);
    } catch (error) {
      applyFieldErrors(error, setError, Object.keys(values));
      setFormError(error);
    }
  });

  return (
    <Card>
      <form onSubmit={onSubmit} noValidate className="grid gap-4">
        {saved && <Alert tone="success">{t('common.saved')}</Alert>}
        {formError && (
          <Alert tone="error" focus>
            {errorMessage(t, formError)}
          </Alert>
        )}
        <TextField label={t('profile.emailReadOnly')} value={profile.email} readOnly />
        <TextField
          label={t('fields.name')}
          autoComplete="name"
          error={fieldErrorText(t, errors.name)}
          {...register('name')}
        />
        <TextField
          label={t('fields.phone')}
          hint={t('fields.phoneHint')}
          type="tel"
          autoComplete="tel"
          error={fieldErrorText(t, errors.phone)}
          {...register('phone')}
        />
        <SelectField
          label={t('fields.language')}
          error={fieldErrorText(t, errors.language)}
          options={selectableLocales().map(({ locale }) => ({
            value: locale,
            label: t(`languages.${locale}`, { lng: 'en' }),
          }))}
          {...register('language')}
        />
        {isVolunteer && (
          <TextField
            label={t('fields.vehicleCapacityKg')}
            type="number"
            min={1}
            step={1}
            inputMode="numeric"
            optional
            optionalText={t('common.optional')}
            error={fieldErrorText(t, errors.vehicleCapacityKg)}
            {...register('vehicleCapacityKg')}
          />
        )}
        <Controller
          control={control}
          name="location"
          render={({ field }) => (
            <div>
              <LocationPicker
                label={t('fields.location')}
                hint={t('profile.locationHint')}
                value={field.value}
                onChange={field.onChange}
                center={config.data?.pilot?.center}
                error={fieldErrorText(
                  t,
                  errors.location ?? errors['location.lat'] ?? errors['location.lng'],
                )}
              />
              {field.value && (
                <Button variant="ghost" className="mt-2" onClick={() => field.onChange(null)}>
                  {t('profile.clearLocation')}
                </Button>
              )}
            </div>
          )}
        />
        <div>
          <Button type="submit" loading={isSubmitting} loadingText={t('common.saving')}>
            {t('common.save')}
          </Button>
        </div>
      </form>
    </Card>
  );
}

export function ProfilePage() {
  const { t } = useTranslation();
  const profile = useProfile();
  return (
    <div className="max-w-2xl">
      <PageHeading lead={t('profile.lead')}>{t('profile.title')}</PageHeading>
      {profile.isPending && <Spinner label={t('app.loading')} />}
      {profile.isError && <Alert tone="error">{errorMessage(t, profile.error)}</Alert>}
      {profile.data && <ProfileForm profile={profile.data} />}
    </div>
  );
}
