import { PageHeading } from '../../components/ui/Feedback.jsx';
import { useTranslation } from 'react-i18next';
import { LABELS, RULES_PAGE_LABELS } from './copy.js';

export { RULES_PAGE_LABELS };
import { RuleAdminPanel } from './RuleAdminPanel.jsx';

/**
 * Admin page for food-safety rules (ADR-0015 D16) at `/admin/food-safety-rules`, routed by
 * integration patch 4 (approved and applied 2026-12-21) behind `RequireRole([ADMIN])`. The server
 * routes it calls (patch 1) are admin-only and decide every request.
 */
export function FoodSafetyRulesPage() {
  useTranslation(); // re-render on a language change: the copy is read live
  return (
    <div className="space-y-6">
      <PageHeading lead={RULES_PAGE_LABELS.lead}>{RULES_PAGE_LABELS.title}</PageHeading>
      <p className="text-sm text-ink-muted">{LABELS.disclaimer}</p>
      <RuleAdminPanel />
    </div>
  );
}
