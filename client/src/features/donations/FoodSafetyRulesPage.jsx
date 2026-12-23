import { PageHeading } from '../../components/ui/Feedback.jsx';
import { DISCLAIMER } from './copy.js';
import { RuleAdminPanel } from './RuleAdminPanel.jsx';

export const RULES_PAGE_LABELS = Object.freeze({
  title: 'Food-safety rules',
  lead: 'Rules decide which food and storage pairs donors may post, and for how long. A new rule or version is saved inactive; activating one needs an owner approval reference.',
});

/**
 * Admin page for food-safety rules (ADR-0015 D16) at `/admin/food-safety-rules`, routed by
 * integration patch 4 (approved and applied 2026-12-21) behind `RequireRole([ADMIN])`. The server
 * routes it calls (patch 1) are admin-only and decide every request.
 */
export function FoodSafetyRulesPage() {
  return (
    <div className="space-y-6">
      <PageHeading lead={RULES_PAGE_LABELS.lead}>{RULES_PAGE_LABELS.title}</PageHeading>
      <p className="text-sm text-ink-muted">{DISCLAIMER}</p>
      <RuleAdminPanel />
    </div>
  );
}
