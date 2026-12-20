import { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import {
  DIETARY_TYPES,
  ORGANIZATION_DOCUMENT_KINDS,
  ORGANIZATION_FIELD_RULES,
  ORGANIZATION_IDENTITY_FIELDS,
  ORGANIZATION_TYPES,
  REQUIRED_DOCUMENTS_BY_TYPE,
  createOrganizationSchemaFor,
  organizationTypeForUser,
  updateOrganizationSchemaFor,
} from '@annmitra/shared';
import { apiRequest } from '../../lib/api.js';
import { applyFieldErrors, errorMessage, fieldErrorText } from '../../lib/errors.js';
import { useOrganization } from '../../lib/queries.js';
import { parseInto } from '../../lib/zodForm.js';
import { usePublicConfig } from '../../app/publicConfig.js';
import { useAuthStore } from '../../stores/authStore.js';
import { Button } from '../../components/ui/Button.jsx';
import { CheckboxField, TextField } from '../../components/ui/Field.jsx';
import { Alert, Card, PageHeading, Spinner, StatusBadge } from '../../components/ui/Feedback.jsx';
import { LocationPicker } from '../../components/map/LocationPicker.jsx';
import { DocumentsSection } from '../verification/DocumentsSection.jsx';
import { VerificationStatus } from '../verification/VerificationStatus.jsx';

const EMPTY_ADDRESS = { line1: '', line2: '', city: '', state: '', postalCode: '' };

function toForm(organization) {
  return {
    name: organization?.name ?? '',
    registrationNo: organization?.registrationNo ?? '',
    fssaiNo: organization?.fssaiNo ?? '',
    address: organization?.address
      ? { ...EMPTY_ADDRESS, ...organization.address, line2: organization.address.line2 ?? '' }
      : { ...EMPTY_ADDRESS },
    location: organization?.location ?? null,
    dailyCapacityServings: organization?.dailyCapacityServings ?? '',
    beneficiaryCount: organization?.beneficiaryCount ?? '',
    dietaryAccepts: organization?.dietaryAccepts ?? [],
    selfPickupEnabled: organization?.selfPickupEnabled ?? false,
  };
}

/** Form values → API body for the type's allowed fields. */
function toBody(values, type, { update }) {
  const rules = ORGANIZATION_FIELD_RULES[type];
  const allowed = [...rules.required, ...rules.optional];
  const body = {};
  for (const key of allowed) {
    let value = values[key];
    if (key === 'dailyCapacityServings' || key === 'beneficiaryCount') {
      value = value === '' ? undefined : Number(value);
    }
    if (typeof value === 'string') value = value.trim();
    if (key === 'address') value = { ...value, line2: value.line2?.trim() || undefined };
    const empty = value === '' || value === undefined || value === null;
    if (empty) {
      if (update && rules.optional.includes(key)) body[key] = null;
      else if (!update) continue;
      else body[key] = undefined;
    } else body[key] = value;
  }
  return body;
}

function OrganizationForm({ type, organization, onSaved }) {
  const { t } = useTranslation();
  const config = usePublicConfig();
  const [saved, setSaved] = useState(false);
  const [formError, setFormError] = useState(null);
  const form = useForm({ defaultValues: toForm(organization) });
  const {
    register,
    control,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isSubmitting },
  } = form;
  const rules = ORGANIZATION_FIELD_RULES[type];
  const shows = (key) => rules.required.includes(key) || rules.optional.includes(key);
  const optional = (key) => rules.optional.includes(key);
  const status = organization?.verification.status;
  const identityLocked = status === 'pending';
  const lockedProps = (key) =>
    identityLocked && ORGANIZATION_IDENTITY_FIELDS.includes(key)
      ? { readOnly: true, 'aria-readonly': true }
      : {};
  const err = (name) =>
    fieldErrorText(t, errors[name] ?? name.split('.').reduce((acc, part) => acc?.[part], errors));

  useEffect(() => reset(toForm(organization)), [organization, reset]);

  const onSubmit = handleSubmit(async (values) => {
    setSaved(false);
    setFormError(null);
    const update = Boolean(organization);
    const body = toBody(values, type, { update });
    const schema = update ? updateOrganizationSchemaFor(type) : createOrganizationSchemaFor(type);
    if (update && identityLocked) {
      for (const key of ORGANIZATION_IDENTITY_FIELDS) delete body[key];
    }
    const parsed = parseInto(schema, body, setError);
    if (!parsed) return;
    try {
      const result = await apiRequest('/organizations/me', {
        method: update ? 'PATCH' : 'POST',
        body: parsed,
      });
      onSaved(result.organization);
      setSaved(true);
    } catch (error) {
      applyFieldErrors(error, setError, Object.keys(values));
      setFormError(error);
    }
  });

  const text = (key, extra = {}) => (
    <TextField
      label={t(`organization.${key}`)}
      optional={optional(key)}
      optionalText={t('common.optional')}
      error={err(key)}
      {...lockedProps(key)}
      {...extra}
      {...register(key)}
    />
  );

  return (
    <Card aria-labelledby="org-form-title">
      <h2 id="org-form-title" className="sr-only">
        {organization ? t('organization.title') : t('organization.createTitle')}
      </h2>
      <form onSubmit={onSubmit} noValidate className="grid gap-4">
        {saved && <Alert tone="success">{t('common.saved')}</Alert>}
        {formError && (
          <Alert tone="error" focus>
            {errorMessage(t, formError)}
          </Alert>
        )}
        {identityLocked && <Alert tone="info">{t('organization.lockedWhilePending')}</Alert>}
        {status === 'verified' && <Alert tone="info">{t('organization.identityWarning')}</Alert>}
        <p className="text-sm text-ink-muted">{t('organization.provisionalFields')}</p>
        {text('name', { autoComplete: 'organization' })}
        {shows('registrationNo') &&
          text('registrationNo', { hint: t('organization.registrationHint') })}
        {shows('fssaiNo') &&
          text('fssaiNo', { hint: t('organization.fssaiHint'), inputMode: 'numeric' })}
        <fieldset className="grid gap-3 sm:grid-cols-2">
          <legend className="mb-1 font-medium sm:col-span-2">{t('organization.address')}</legend>
          <TextField
            className="sm:col-span-2"
            label={t('organization.line1')}
            autoComplete="address-line1"
            error={err('address.line1')}
            {...lockedProps('address')}
            {...register('address.line1')}
          />
          <TextField
            className="sm:col-span-2"
            label={t('organization.line2')}
            optional
            optionalText={t('common.optional')}
            autoComplete="address-line2"
            error={err('address.line2')}
            {...lockedProps('address')}
            {...register('address.line2')}
          />
          <TextField
            label={t('organization.city')}
            autoComplete="address-level2"
            error={err('address.city')}
            {...lockedProps('address')}
            {...register('address.city')}
          />
          <TextField
            label={t('organization.state')}
            autoComplete="address-level1"
            error={err('address.state')}
            {...lockedProps('address')}
            {...register('address.state')}
          />
          <TextField
            label={t('organization.postalCode')}
            autoComplete="postal-code"
            inputMode="numeric"
            error={err('address.postalCode')}
            {...lockedProps('address')}
            {...register('address.postalCode')}
          />
        </fieldset>
        <Controller
          control={control}
          name="location"
          render={({ field }) => (
            <LocationPicker
              label={t('fields.location')}
              value={field.value}
              onChange={field.onChange}
              center={config.data?.pilot?.center}
              disabled={identityLocked}
              error={err('location') ?? err('location.lat') ?? err('location.lng')}
            />
          )}
        />
        {shows('dailyCapacityServings') &&
          text('dailyCapacityServings', { type: 'number', min: 1, step: 1, inputMode: 'numeric' })}
        {shows('beneficiaryCount') &&
          text('beneficiaryCount', { type: 'number', min: 1, step: 1, inputMode: 'numeric' })}
        {shows('dietaryAccepts') && (
          <fieldset>
            <legend className="font-medium">{t('organization.dietaryAccepts')}</legend>
            <div className="mt-1 flex flex-wrap gap-4">
              {DIETARY_TYPES.map((diet) => (
                <CheckboxField
                  key={diet}
                  label={t(`organization.diet.${diet}`)}
                  value={diet}
                  {...register('dietaryAccepts')}
                />
              ))}
            </div>
            {err('dietaryAccepts') && (
              <p className="text-sm font-medium text-danger">{err('dietaryAccepts')}</p>
            )}
          </fieldset>
        )}
        {shows('selfPickupEnabled') && (
          <CheckboxField
            label={t('organization.selfPickupEnabled')}
            hint={t('organization.selfPickupHint')}
            {...register('selfPickupEnabled')}
          />
        )}
        <div>
          <Button type="submit" loading={isSubmitting} loadingText={t('common.saving')}>
            {organization ? t('common.save') : t('organization.create')}
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** The caller's organisation: profile, documents and verification (PHASE-3 §5, §6). */
export function OrganizationPage() {
  const { t } = useTranslation();
  const user = useAuthStore((state) => state.user);
  const queryClient = useQueryClient();
  const organization = useOrganization();
  const type = organizationTypeForUser(user);
  const setOrganization = (value) => queryClient.setQueryData(['organization'], value);
  const org = organization.data;

  return (
    <div className="grid max-w-3xl gap-6">
      <PageHeading lead={org ? undefined : t('organization.createLead')}>
        {org ? org.name : t('organization.createTitle')}
      </PageHeading>
      {type === ORGANIZATION_TYPES.FOOD_BUSINESS && org === null && (
        <p className="-mt-4 text-ink-muted">{t('dashboard.businessOptional')}</p>
      )}
      {org && (
        <p className="-mt-4 flex items-center gap-3">
          <span>{t(`organizationTypes.${org.type}`)}</span>
          <StatusBadge
            status={org.verification.status}
            label={t(`status.${org.verification.status}`)}
          />
        </p>
      )}
      {organization.isPending && <Spinner label={t('app.loading')} />}
      {organization.isError && <Alert tone="error">{errorMessage(t, organization.error)}</Alert>}
      {!organization.isPending && !organization.isError && (
        <>
          {!user.isEmailVerified && !org && (
            <Alert tone="info">{t('verification.emailFirst')}</Alert>
          )}
          <OrganizationForm type={type} organization={org} onSaved={setOrganization} />
          {org && (
            <>
              <DocumentsSection
                documents={org.verification.documents}
                kinds={ORGANIZATION_DOCUMENT_KINDS}
                requiredKinds={REQUIRED_DOCUMENTS_BY_TYPE[org.type]}
                basePath="/organizations/me/documents"
                locked={org.verification.status === 'pending'}
                canUpload={user.isEmailVerified}
                onChanged={(body) => setOrganization(body.organization)}
              />
              <VerificationStatus
                verification={org.verification}
                submitPath="/organizations/me/submit"
                emailVerified={user.isEmailVerified}
                onChanged={(body) => setOrganization(body.organization)}
              />
            </>
          )}
        </>
      )}
    </div>
  );
}
