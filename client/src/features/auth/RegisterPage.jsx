import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ALL_PARTNER_TYPES, SIGNUP_ROLES, registerSchema } from '@annmitra/shared';
import { apiRequest } from '../../lib/api.js';
import { errorMessage, fieldErrorText } from '../../lib/errors.js';
import { selectableLocales } from '../../i18n/index.js';
import { Button } from '../../components/ui/Button.jsx';
import { SelectField, TextField } from '../../components/ui/Field.jsx';
import { Alert, PageHeading } from '../../components/ui/Feedback.jsx';
import { useApiForm } from './useAuthForm.js';

/** Registration (PHASE-1 §5). It never signs the user in: next is "check your email". */
export function RegisterPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { form, formError, submitWith } = useApiForm(registerSchema, {
    name: '',
    email: '',
    phone: '',
    password: '',
    role: undefined,
    partnerType: undefined,
    language: i18n.language,
  });
  const {
    register,
    watch,
    formState: { errors, isSubmitting },
  } = form;
  const role = watch('role');

  const onSubmit = submitWith(async (values) => {
    const body = { ...values };
    if (body.role !== 'partner') delete body.partnerType;
    await apiRequest('/auth/register', { method: 'POST', body, auth: false });
    navigate('/check-email', { replace: true });
  });

  return (
    <>
      <PageHeading lead={t('auth.registerLead')}>{t('auth.registerTitle')}</PageHeading>
      <form onSubmit={onSubmit} noValidate className="grid gap-4">
        {formError && (
          <Alert tone="error" focus>
            {errorMessage(t, formError)}
          </Alert>
        )}
        <fieldset>
          <legend className="font-medium">{t('fields.role')}</legend>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {SIGNUP_ROLES.map((value) => (
              <label
                key={value}
                className="flex min-h-11 cursor-pointer flex-col rounded-xl p-3 ring-1 ring-inset ring-line has-[:checked]:bg-panel has-[:checked]:ring-2 has-[:checked]:ring-primary has-[:focus-visible]:outline has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-primary-700"
              >
                <span className="flex items-center gap-2 font-semibold">
                  <input
                    type="radio"
                    value={value}
                    className="size-4 accent-primary"
                    {...register('role')}
                  />
                  {t(`roles.${value}`)}
                </span>
                <span className="mt-1 text-sm text-ink-muted">{t(`roleHints.${value}`)}</span>
              </label>
            ))}
          </div>
          {errors.role && (
            <p className="mt-1 text-sm font-medium text-danger">{fieldErrorText(t, errors.role)}</p>
          )}
        </fieldset>
        {role === 'partner' && (
          <SelectField
            label={t('fields.partnerType')}
            error={fieldErrorText(t, errors.partnerType)}
            options={[
              { value: '', label: '—' },
              ...ALL_PARTNER_TYPES.map((value) => ({ value, label: t(`partnerTypes.${value}`) })),
            ]}
            {...register('partnerType', { setValueAs: (value) => value || undefined })}
          />
        )}
        <TextField
          label={t('fields.name')}
          autoComplete="name"
          error={fieldErrorText(t, errors.name)}
          {...register('name')}
        />
        <TextField
          label={t('fields.email')}
          type="email"
          autoComplete="email"
          error={fieldErrorText(t, errors.email)}
          {...register('email')}
        />
        <TextField
          label={t('fields.phone')}
          hint={t('fields.phoneHint')}
          type="tel"
          autoComplete="tel"
          error={fieldErrorText(t, errors.phone)}
          {...register('phone')}
        />
        <TextField
          label={t('fields.password')}
          hint={t('fields.passwordHint')}
          type="password"
          autoComplete="new-password"
          error={fieldErrorText(t, errors.password)}
          {...register('password')}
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
        <Button type="submit" loading={isSubmitting} loadingText={t('auth.registering')}>
          {t('auth.registerButton')}
        </Button>
        <p className="text-center text-ink-muted">
          {t('auth.haveAccount')}{' '}
          <Link to="/login" className="font-semibold">
            {t('nav.signIn')}
          </Link>
        </p>
      </form>
    </>
  );
}
