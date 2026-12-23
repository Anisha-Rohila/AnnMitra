import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '../../components/ui/Button.jsx';
import { Alert, Spinner } from '../../components/ui/Feedback.jsx';
import { CATEGORY_LABELS, STORAGE_LABELS, requestMessageFor } from './copy.js';
import { RuleActivationForm } from './RuleActivationForm.jsx';
import { RuleForm } from './RuleForm.jsx';
import { RuleHistory } from './RuleHistory.jsx';
import { useSingleFlight } from './useSingleFlight.js';
import * as rulesApi from './rulesApi.js';

/** Shared with any page that shows rules, so a change here refreshes it too. */
export const RULES_QUERY_KEY = Object.freeze(['admin', 'food-safety-rules']);

export const PANEL_LABELS = Object.freeze({
  loading: 'Loading food-safety rules',
  loadError: 'The rules could not be loaded. Try again.',
  retry: 'Try again',
  newRule: 'New rule',
  newVersion: 'New version',
  activate: 'Activate…',
  deactivate: 'Deactivate',
  confirmDeactivate: 'Yes, deactivate',
  keep: 'Keep active',
  deactivateText:
    'Deactivate this rule? Donors will not be able to post this food and storage until another version is activated.',
  close: 'Close',
  created: 'Saved as an inactive rule.',
  activated: 'Rule activated.',
  deactivated: 'Rule deactivated.',
});

const describe = (rule) =>
  `${CATEGORY_LABELS[rule.category] ?? rule.category} · ${STORAGE_LABELS[rule.storage] ?? rule.storage} · v${rule.version}`;

/**
 * Admin rule management (ADR-0015 D16) built on the mounted rule API (patch 1), shown by
 * `FoodSafetyRulesPage` at `/admin/food-safety-rules` (patch 4, applied). Every check is repeated
 * by the server; this panel never marks a rule approved, and activation always goes through
 * `RuleActivationForm`.
 *
 * @param {{ api?: Pick<typeof rulesApi, 'fetchRules' | 'createRule' | 'createRuleVersion' |
 *   'activateRule' | 'deactivateRule'> }} props `api` is replaceable for tests only.
 */
export function RuleAdminPanel({ api = rulesApi }) {
  const [selected, setSelected] = useState(null);
  const [mode, setMode] = useState(null); // 'create' | 'version' | 'activate' | 'deactivate'
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [status, setStatus] = useState('');
  const headingRef = useRef(null);
  const singleFlight = useSingleFlight();

  const query = useQuery({ queryKey: RULES_QUERY_KEY, queryFn: () => api.fetchRules() });
  const rules = query.data ?? [];
  const state =
    query.isPending || (query.isError && query.isFetching)
      ? 'loading'
      : query.isError
        ? 'error'
        : 'ready';
  const load = () => query.refetch();

  useEffect(() => {
    if (mode) headingRef.current?.focus();
  }, [mode, selected]);

  const close = () => {
    setMode(null);
    setError(null);
  };

  /**
   * Run one write at a time, then reload the list; errors stay in the open form. After a 409
   * the list is reloaded too, so the history shows what changed underneath.
   */
  const run = (work, done) =>
    singleFlight(async () => {
      setBusy(true);
      setError(null);
      try {
        await work();
        setMode(null);
        setSelected(null);
        setStatus(done);
        await load();
      } catch (e) {
        setError(requestMessageFor(e?.code));
        if (e?.status === 409) await load();
      } finally {
        setBusy(false);
      }
    });

  const open = (nextMode, rule = selected) => {
    setStatus('');
    setError(null);
    setSelected(rule);
    setMode(nextMode);
  };

  return (
    <section aria-labelledby="rule-admin-heading" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="rule-admin-heading" className="text-lg font-semibold">
          Food-safety rules
        </h2>
        <Button onClick={() => open('create', null)} disabled={busy || mode === 'create'}>
          {PANEL_LABELS.newRule}
        </Button>
      </div>
      <p role="status" aria-live="polite" className="text-sm">
        {status}
      </p>

      {mode && (
        <div className="rounded border border-ink-muted/30 p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 ref={headingRef} tabIndex={-1} className="font-semibold">
              {mode === 'create' ? PANEL_LABELS.newRule : describe(selected)}
            </h3>
            <Button variant="secondary" onClick={close} disabled={busy}>
              {PANEL_LABELS.close}
            </Button>
          </div>
          {mode === 'create' && (
            <RuleForm
              onSubmit={(data) => run(() => api.createRule(data), PANEL_LABELS.created)}
              busy={busy}
              serverError={error}
            />
          )}
          {mode === 'version' && (
            <RuleForm
              baseRule={selected}
              onSubmit={(data) =>
                run(() => api.createRuleVersion(selected.id, data), PANEL_LABELS.created)
              }
              busy={busy}
              serverError={error}
            />
          )}
          {mode === 'activate' && (
            <RuleActivationForm
              rule={selected}
              onActivate={({ approvalReference }) =>
                run(() => api.activateRule(selected.id, approvalReference), PANEL_LABELS.activated)
              }
              onCancel={close}
              busy={busy}
              error={error ?? undefined}
            />
          )}
          {mode === 'deactivate' && (
            <div className="flex flex-col gap-3">
              <p>{PANEL_LABELS.deactivateText}</p>
              {error && <Alert tone="error">{error}</Alert>}
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="danger"
                  disabled={busy}
                  onClick={() =>
                    run(() => api.deactivateRule(selected.id), PANEL_LABELS.deactivated)
                  }
                >
                  {PANEL_LABELS.confirmDeactivate}
                </Button>
                <Button variant="secondary" onClick={close} disabled={busy}>
                  {PANEL_LABELS.keep}
                </Button>
              </div>
            </div>
          )}
          {mode === 'selected' && (
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => open('version')}>
                {PANEL_LABELS.newVersion}
              </Button>
              {selected.active ? (
                <Button variant="secondary" onClick={() => open('deactivate')}>
                  {PANEL_LABELS.deactivate}
                </Button>
              ) : (
                <Button onClick={() => open('activate')}>{PANEL_LABELS.activate}</Button>
              )}
            </div>
          )}
        </div>
      )}

      {state === 'loading' && <Spinner label={PANEL_LABELS.loading} />}
      {state === 'error' && (
        <Alert tone="error">
          <p>{PANEL_LABELS.loadError}</p>
          <Button variant="secondary" onClick={load} className="mt-2">
            {PANEL_LABELS.retry}
          </Button>
        </Alert>
      )}
      {state === 'ready' && (
        <RuleHistory rules={rules} onSelect={(rule) => open('selected', rule)} />
      )}
    </section>
  );
}
