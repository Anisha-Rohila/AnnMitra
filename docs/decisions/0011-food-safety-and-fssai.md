# ADR-0011: Food-safety rules and FSSAI verification

- Status: Accepted — **rule values pending FSSAI verification**

## Context
Secondary sources indicate that the FSS (Recovery and Distribution of Surplus Food)
Regulations, 2019 exist, that surplus-food distribution organisations register with FSSAI,
that donors maintain surplus food per Schedule I, that unsafe or past-shelf-life food must not
be distributed, and that records (parties, date, item, batch/manufacturing date) are kept.
Sources disagree on dates, and the official text has not yet been reviewed.

## Decision
- Safety limits live in an admin-managed `FoodSafetyRule` table (category × storage → max hours,
  with a citation and version). They are not hard-coded.
- **Before Phase 4**, the official gazette text and any later amendments will be read, and
  default rule values, NGO verification fields and record-keeping fields aligned with them.
- Required listing data, server-side validation, automatic expiry, condition checklist and
  safety reports are implemented as specified in REQUIREMENTS.md §5.
- AnnMitra **never claims to certify food safety**. UI copy uses "donor-declared" and states
  that AnnMitra does not inspect or certify food.

## References
- FSSAI press release, gazette notification on surplus food (06 Aug 2019):
  https://www.fssai.gov.in/upload/uploadfiles/files/Press_Release_Gazette_Notification_Surplus_Food_06_08_2019.pdf
- FAOLEX/ECOLEX entry:
  https://www.ecolex.org/details/legislation/food-safety-and-standards-recovery-and-distribution-of-surplus-food-regulations-2019-lex-faoc194992/
