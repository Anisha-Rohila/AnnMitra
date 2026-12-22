import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MAX_DOCUMENTS, DOCUMENT_MAX_BYTES } from '@annmitra/shared';
import { apiRequest, downloadDocument } from '../../lib/api.js';
import { errorMessage } from '../../lib/errors.js';
import { formatBytes, formatDateTime } from '../../lib/format.js';
import { Button } from '../../components/ui/Button.jsx';
import { SelectField } from '../../components/ui/Field.jsx';
import { Alert, Card } from '../../components/ui/Feedback.jsx';

const ACCEPT = 'application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png';

/**
 * Upload, list, download and remove verification documents (PHASE-3 §7). The server decides
 * the file type from its content; the checks here only give faster feedback.
 *
 * @param {{ documents: any[], kinds: readonly string[], requiredKinds: readonly string[],
 *   basePath: string, locked: boolean, canUpload: boolean, onChanged: (body: any) => void }} props
 */
export function DocumentsSection({
  documents,
  kinds,
  requiredKinds,
  basePath,
  locked,
  canUpload,
  onChanged,
}) {
  const { t, i18n } = useTranslation();
  const fileRef = useRef(null);
  const [kind, setKind] = useState(requiredKinds[0] ?? kinds[0]);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [localError, setLocalError] = useState(null);
  const full = documents.length >= MAX_DOCUMENTS;

  const upload = async (event) => {
    event.preventDefault();
    setError(null);
    setLocalError(null);
    const file = fileRef.current?.files?.[0];
    if (!file) return setLocalError('FILE_REQUIRED');
    if (file.size > DOCUMENT_MAX_BYTES) return setLocalError('FILE_TOO_LARGE');
    const form = new FormData();
    form.append('kind', kind);
    form.append('file', file);
    setBusy('upload');
    try {
      onChanged(await apiRequest(basePath, { method: 'POST', form }));
      fileRef.current.value = '';
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  };

  const remove = async (doc) => {
    setError(null);
    setBusy(doc.id);
    try {
      onChanged(await apiRequest(`${basePath}/${doc.id}`, { method: 'DELETE' }));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card aria-labelledby="documents-title">
      <h2 id="documents-title" className="text-2xl font-bold">
        {t('documents.title')}
      </h2>
      <p className="mt-1 text-ink-muted">{t('documents.lead')}</p>
      {requiredKinds.length > 0 && (
        <p className="mt-1 text-sm font-medium">
          {t('documents.required', {
            kinds: requiredKinds.map((k) => t(`documents.kinds.${k}`)).join(', '),
          })}
        </p>
      )}
      {error && (
        <Alert tone="error" className="mt-4">
          {errorMessage(t, error)}
        </Alert>
      )}
      {documents.length === 0 ? (
        <p className="mt-4 text-ink-muted">{t('documents.none')}</p>
      ) : (
        <ul className="mt-4 divide-y divide-line">
          {documents.map((doc) => (
            <li key={doc.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                <p className="font-semibold">{t(`documents.kinds.${doc.kind}`)}</p>
                <p className="text-sm text-ink-muted">
                  {doc.fileName} · {formatBytes(doc.size)} ·{' '}
                  {t('documents.uploaded', { time: formatDateTime(doc.uploadedAt, i18n.language) })}
                </p>
              </div>
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  aria-label={`${t('common.download')}: ${doc.fileName}`}
                  onClick={() =>
                    downloadDocument(`${basePath}/${doc.id}`, doc.fileName).catch(setError)
                  }
                >
                  {t('common.download')}
                </Button>
                {!locked && canUpload && (
                  <Button
                    variant="ghost"
                    aria-label={`${t('common.remove')}: ${doc.fileName}`}
                    loading={busy === doc.id}
                    onClick={() => remove(doc)}
                  >
                    {t('common.remove')}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {!locked && canUpload && !full && (
        <form
          onSubmit={upload}
          className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
        >
          <SelectField
            label={t('documents.kind')}
            value={kind}
            onChange={(event) => setKind(event.target.value)}
            options={kinds.map((value) => ({ value, label: t(`documents.kinds.${value}`) }))}
          />
          <div>
            <label htmlFor="document-file" className="block font-medium">
              {t('documents.file')}
            </label>
            <input
              id="document-file"
              ref={fileRef}
              type="file"
              accept={ACCEPT}
              aria-invalid={localError ? true : undefined}
              aria-describedby={localError ? 'document-file-error' : undefined}
              className="mt-1 block min-h-11 w-full rounded-xl border border-line bg-white px-3 py-2 file:mr-3 file:rounded-lg file:border-0 file:bg-panel file:px-3 file:py-1.5 file:font-semibold"
            />
          </div>
          <Button type="submit" loading={busy === 'upload'} loadingText={t('documents.uploading')}>
            {t('documents.upload')}
          </Button>
          {localError && (
            <p id="document-file-error" className="text-sm font-medium text-danger sm:col-span-3">
              {t(`errors.${localError}`)}
            </p>
          )}
        </form>
      )}
    </Card>
  );
}
