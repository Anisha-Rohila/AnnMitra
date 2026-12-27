# ADR-0015: Phase 4 — FSSAI findings, food-safety rules, donations, photos, declaration

- Status: **Proposed (2026-12-21), revision 4.** Not accepted. Implemented Phase 4 engineering is
  on `main`, including the owner-approved college-project declaration `2026-12-v1` (D9; not legal
  approval), but no food-safety rule is seeded or active, so every new post is refused and nothing
  is authorised for pilot or production use. Approving this record does **not** activate any rule,
  choose a declaration text, add a category, give legal approval or authorise a launch. Each §8
  item needs its own explicit owner decision. Already decided: this record and
  [PHASE-4.md](../phases/PHASE-4.md) as documentation only (item 1), the declaration text (D9, item
  5), the Use-by cut-off (Q12, item 6), rule administration (D16, item 7) and the audit system
  context (D17, item 8), and the rejection of the category change P1 (D2, item 2, 2026-12-26), which
  withdraws C1 (§5.2, item 3). Also decided 2026-12-26: the pilot blockers are confirmed as
  mandatory (§7, item 9), and the candidate rules C2–C4 are each held, inactive and unseeded (§5.2,
  item 4). Q20 remains undecided. The record as a whole stays Proposed.
- §8 lists a **proposed recommendation** for every item. Recommendations are not approvals: every
  item stays **owner approval pending** until the owner decides it explicitly.
- **Owner decisions recorded (2026-12-22).** This list holds only explicit owner decisions
  (approvals, a rejection, holds and a confirmation); the record as a whole stays Proposed.
  - **Q12 Use-by cut-off (§8 item 6): `start_of_day`.** The limit for a packaged item is 00:00
    Asia/Kolkata (UTC+05:30, no daylight saving) at the start of its Use-by date, i.e. 18:30 UTC
    on the previous calendar day. The item is refused when `now >= limit`, and `safeUntil` may
    not be later than the limit (equal is allowed). The Use-by value is a calendar date
    `YYYY-MM-DD` with no time or zone, sent unchanged by the client; a non-existent date (e.g.
    `2027-02-29`) or any other format is `USE_BY_DATE_REQUIRED`. The limit is computed with UTC
    arithmetic only, so the server's or device's time zone has no effect (tested in UTC,
    America/Los_Angeles and Pacific/Kiritimati). The policy stays an explicit required argument
    in shared code; the server's single constant `USE_BY_CUTOFF` holds the approved value. Not
    approved by this: any rule (C2–C4), the declaration, or posting itself.
  - **CORS `Idempotency-Key` (part of integration patch 2).** `Idempotency-Key` is added to the
    `/api/v1` CORS `allowedHeaders` (with `Content-Type` and `Authorization`); origins, methods
    and credentials are unchanged (PHASE-4-PLAN §29.2). The rest of patch 2 and patch 5 were approved
    later on 2026-12-22 and applied.
  - **D17 request-less audit (§8 item 8), approved 2026-12-24: Option A** (PHASE-4-PLAN §7.1).
    `buildAuditEntry` accepts `ip: 'system'`, with no actor, for exactly three actions:
    `admin.seeded` (unchanged), `donation.expired` and `food_safety_rule.created`. Every other
    action still needs a valid IPv4 or IPv6 client address. No "system" user and no loopback IP.
    Owner clarification (2026-12-24): a `'system'` entry must have no actor; `buildAuditEntry` is to
    reject one that has an actor, for each of the three actions. This approves the audit rule only.
    The audit rule was **implemented 2026-12-24** (PHASE-4-PLAN §47.1); the sweeper, any expiry
    schedule and the seed script are not built or enabled (PHASE-4-PLAN §47). Not approved by this:
    posting, the declaration, any rule (C2–C4) or any other §8 item.
  - **Q13 donor declaration (§8 item 5), owner decision 2026-12-25: `2026-12-v1` set for a
    college-level academic project** (D9). This is the owner's choice of wording for a student
    project. It is **not** legal approval, not qualified Indian food-law review and not FSSAI
    certification, and AnnMitra makes no FSSAI compliance claim for it. Both posting gates stay
    enforced on the server: a current declaration version and an active, cited food-safety rule.
    No rule is active, so a new post is refused before admission with `SAFETY_RULE_MISSING` on
    `items`, and Post food has no submit path. Not approved by this: any rule (C2–C4), activating
    a rule, connecting Post food's submit, or any other §8 item.
  - **Patches 3, 7 and 6 (2026-12-22), applied in that order with the reviewed contents only:**
    client `Idempotency-Key` and donation API functions (3); `server.js` donation wiring with
    the private `donation-photos` store, `sharp` and `USE_BY_CUTOFF` (7); donor "My listings"
    (6). Not approved by this: connecting Post food's submit, any declaration, any rule
    activation, D17 or automatic expiry, retention periods, or public photo access.
  - **§8 items 1 and 7, owner approval 2026-12-21 (recorded here 2026-12-26):** this record and
    PHASE-4.md approved as **documentation only** (item 1: not legal approval, not launch
    authorisation; the record stays Proposed), and the D16 rule-administration design (item 7):
    rules inactive by default, activated separately with a binding citation and an approval
    reference, and audited. Approving D16 approves no rule. Also approved 2026-12-21: the donor
    wording "active rule" (PHASE-4-PLAN §28).
  - **P1 category change (§8 item 2), owner decision 2026-12-26: rejected.** "ADR-0015 §8 item 2
    (P1): Rejected by owner on 2026-12-26. The existing seven approved food categories remain
    unchanged. `cooked_meal` is retained and receives no rule under this proposal. Reconsideration
    requires Q15, Q16 and Q18 to be resolved." The proposed split into `cooked_gravy_dish` and
    `cooked_dry_dish` is withdrawn, and with it C1 (§8 item 3), as D2 records ("If P1 is rejected,
    C1 is withdrawn"). The category implementation is unchanged. Not approved by this: any rule
    (C2–C4), activating a rule, connecting Post food's submit, or any other §8 item; posting still
    needs an active rule.
  - **Pilot blockers (§8 item 9), owner decision 2026-12-26: confirmed; all mandatory.** Confirming
    the blockers satisfies none of them. Still required before any pilot: the written review by a
    qualified Indian food-law adviser (Q13, Q15, Q16, Q17, Q19, the declaration `2026-12-v1` and the
    disclaimer); the manual rechecks of S1 and S2 amendments (Q8, Q10) and of IFSA guidance if
    obtained (Q2); at least one owner-approved, legally reviewed rule activated with its approval
    reference (D16); and ADR-0014's ClamAV and live-Cloudinary items.
  - **C2, C3 and C4 (§8 item 4), owner decision 2026-12-26: each held.** C2: hold. C3: hold. C4:
    hold. Each stays inactive and unseeded until the required legal review (Q13) and the Q8/Q10
    rechecks are complete. A hold is neither an approval nor a rejection. Any later approval is a
    separate decision per candidate, and activation is a further D16 step with a binding citation
    and an approval reference.
  - **Q20 (individual donors' cold chain): undecided.** The C3 and C4 holds do not decide it; a
    separate owner decision on Q20 is needed before C3 or C4 can be reconsidered.
  - Operational state after these decisions: the seven approved categories are unchanged; P1 is
    rejected and C1 withdrawn; no rule is active or seeded; posting is closed and Post food's submit
    is not connected; the expiry sweeper is not built or scheduled. Nothing here authorises a pilot
    or production use.
- Resolves (when accepted): the pre-Phase-4 verification required by
  [ADR-0011](0011-food-safety-and-fssai.md).
- Amends on acceptance: ARCHITECTURE §6 (food safety), §8 (Donation, FoodSafetyRule), §11 (adds
  `sharp`), §12 (`jobs/`; `scripts/seedReference.js` only with D17). Until then ARCHITECTURE is
  unchanged except for a pointer in §6. Only if D17 is approved: the Phase 1 audit service's
  `ip: 'system'` rule ([PHASE-1.md](../phases/PHASE-1.md) §6). Until then Phase 1 audit behaviour is
  unchanged.
- Owner decisions D1–D12 of 2026-12-20 (approved with clarifications) are preserved in §4. Where
  this record proposes something different, it is marked **Proposed change** and needs approval.

### Revision history

- **Revision 1 (2026-12-20):** first research and decisions. Its rules R1/R2 are **withdrawn**: they
  treated the catering guide's display rule ("hot food … below 65 °C must be consumed with 2
  hours") as a room-temperature shelf life, which it is not, and the guide is not regulation.
- **Revision 2 (2026-12-20):** read Schedule 4 of the Licensing and Registration Regulations;
  classified sources; candidate rules C1–C4; declaration review.
- **Revision 3 (2026-12-21), consistency and safety review:**
  - Revision 2 had replaced the approved category `cooked_meal` with `cooked_gravy_dish` and
    `cooked_dry_dish` without approval. The **approved list is restored** (D2). The split is now
    the separate Proposed change **P1**, and C1 depends on it.
  - C1's applicability ("should", catering, "during display or sale") is recorded as an
    **unresolved legal question**; C1 cannot be activated while it is open (§5.2, Q15).
  - C2–C4 rechecked provision by provision. "Unopened" is identified as an AnnMitra policy
    requirement, not a quoted regulatory requirement (D10). A label-storage field and a
    mismatch check are added, so "stored as labelled" is checked rather than only confirmed.
  - The Use-by cut-off is the **start** of the Use-by date (stricter); approved by the owner on
    2026-12-22 (Q12, §8 item 6).
  - Admin-created rules are now created **inactive** and need a separate, audited activation that
    requires a binding citation (D16). Revision 2 let an admin create an active rule directly.
  - Declaration: Options A and B are both preserved, neither is published, and a clause-by-clause
    comparison is added (D9).
  - Wording rules (D15) cover every user-visible label, the countdown and error messages; the
    distinction between the donor-declared use-by time and a packaged item's label Use-by date is
    made explicit.
  - Legal review is a **CEC Landran pilot blocker** (§7).
  - Sources (§2) re-verified with exact provisions, dates and URLs; Version III of the Labelling
    compendium added as the in-force cross-check.
- **Revision 4 (2026-12-21), decision matrix and readiness:**
  - §8 records a conservative proposed recommendation per item (owner approval pending): reject
    P1, withdraw C1, hold C2–C4, no declaration until legal review, keep the start-of-date
    cut-off, adopt D16, keep every pilot blocker.
  - D16: seeding inserts rules **inactive** only; activation also requires an owner-approval
    reference (proposed).
  - D17 (new, proposed): the sweeper's and seed script's audit entries have no HTTP request, which
    the approved Phase 1 audit service refuses today.
  - D9: where approved declaration versions are stored, and how tests use a fixture version.
  - Sources S1–S4 and S6 rechecked against freshly downloaded official PDFs (§2.4).
  - The implementation-readiness checklist is in PHASE-4 §15.

## 1. Context

ADR-0011 requires that, before Phase 4, the official text of the FSS (Recovery and Distribution of
Surplus Food) Regulations, 2019 and any later amendments be read, and that default
`FoodSafetyRule` values be set only from verified, cited sources. The owner added:

- No invented or assumed safe-hour limits.
- A rule needs authoritative evidence for the exact food category, storage condition and time.
- Without that evidence, a category × storage pair has **no active rule**, and posting it fails
  closed.
- Unverified sources, including any reachable only by bypassing TLS verification, are not used.
- Nothing is seeded or activated without the owner's individual approval.

## 2. Sources

**Binding** means regulations made under section 92 of the Food Safety and Standards Act, 2006
and published in the Gazette of India; FSSAI consolidated compendiums of those regulations are
used as the text of record where the gazette PDF itself was not read. **Guidance** means FSSAI
documents that are not regulations; guidance is never the sole basis of a rule. **Unverified**
means not read over a trusted connection, or read only in fragments; unverified material is not
relied on.

### 2.1 Binding

| Id  | Document                                                                                                                  | Version / date                                                                                                                                                    | Exact provisions relied on                                                                                                  | URL                                                                                                                 | How read                                                                                                         |
| --- | ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| S1  | FSS (Recovery and Distribution of Surplus Food) Regulations, 2019. Notification F. No. REG/11/27/Surplus Food/FSSAI-2017 | Dated 26.07.2019; Gazette of India, Extraordinary, Part III, Section 4, **No. 278, 30.07.2019**; compliance by 01.07.2020 (Reg 1(2))                           | Reg 2(1)(b),(d),(e); 4(3),(4); 5(3); 6(1)–(4); 7; 10(2); Schedule I 1(1),(3),(5), 2(1),(3),(6); Schedule II                 | https://www.fssai.gov.in/upload/uploadfiles/files/Gazette_Notification_Surplus_Food_06_08_2019.pdf                  | Official gazette PDF, full English and Hindi text                                                                |
| S2  | FSS (Labelling and Display) Regulations, 2020 — FSSAI consolidated compendium                                            | **Version IX, 04.12.2026** (current consolidation)                                                                                                                | Reg 2(1)(c) Best before; 2(1)(u) Use by / expiry; 5(9) batch; 5(10)(a),(c),(d) date marking; 5(14) allergens; 8(4) food service | https://www.fssai.gov.in/docs/food-law/regulations/Comp_Labelling_Display_Version_IX_04_12_2026.pdf                 | Compendium text                                                                                                  |
| S2a | The same regulations — FSSAI compendium                                                                                   | **Version III, 01.07.2022** (in-force cross-check; compliance from 01.07.2022 by FSSAI direction F.No. REG/L&D-Extension/FSSAI-2021 of 22.10.2021, as recorded in the compendium) | The same provisions; wording identical to S2                                                                                | https://www.fssai.gov.in/upload/uploadfiles/files/Compendium_Labelling_Display_30_06_2022.pdf                       | Compendium text                                                                                                  |
| S6  | FSS (Licensing and Registration of Food Businesses) Regulations, 2011 — FSSAI consolidated compendium                     | **Version III, 04.12.2026**                                                                                                                                       | Reg 2.1.2(2); Schedule 4 Part V (catering / food service), sections II 3(f), IV (3),(4),(8), VI items 5 and 6               | https://www.fssai.gov.in/docs/food-law/regulations/Comp_Licensing_Registration_Version_III_04_12_2026.pdf          | Compendium text                                                                                                  |

Force of S6 Schedule 4: Reg 2.1.2(2) lets the Licensing Authority, if a food business operator
"has failed to comply with … the safety requirements given in Schedule 4", "give appropriate
direction to the Food Business Operator to comply with". Many Schedule 4 items are worded
"should"; whether such an item is a mandatory limit is unresolved (Q15).

### 2.2 Guidance (recorded, never the sole basis of a rule)

| Id  | Document                                                                                                         | Version / date                                  | URL                                                                                                 | How read                                    |
| --- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| S3  | FSSAI, _Food Industry Guide to implement GMP/GHP requirements — Catering_ ("based on Part II of Schedule 4"); its disclaimer says the regulation prevails | First Edition, October 2017 (file dated 19.01.2018) | https://fssai.gov.in/docs/business/guidance/Guidance_Document_Catering_Sector_19_01_2018.pdf        | §2.5, §2.6, HACCP annex                     |
| S4  | FSSAI Hygiene Rating Checklist — Food Service Establishments / Bakery / Restaurants, and Sweet Shop (sample)      | PDF created 27.01.2023                          | https://hygiene.fssai.gov.in/resources/sample_checklist.pdf                                         | Temperature items                            |

### 2.3 Unverified (not relied on)

| Id  | Document                                                                         | Why unverified                                                                                                                                                             |
| --- | -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S5  | FSSAI Indian Food Sharing Alliance (IFSA), _Guidance for fresh cooked food_ — https://sharefood.eatrightindia.gov.in/guidance-for-fresh-cooked-food.html | TLS chain untrusted (`SEC_E_UNTRUSTED_ROOT`); verification was not bypassed. Search snippets mention a 4 h / 60 °C route; not used (Q2). |
| S7  | FSS (Labelling and Display) First Amendment Regulations, 2026 (notification of 24.03.2026, in force 01.07.2027 as reported) | Gazette PDF fetched, only fragments extractable (infant-nutrition RDA, raw commodities, logos on small packs, non-retail containers). Not shown to touch the cited provisions; not verified (Q10). |
| S8  | FSS (Labelling and Display) Second Amendment Regulations, 2026 (reported: milk logo, in force 01.07.2028) — e-Gazette | e-Gazette TLS certificate failed verification; not read (Q10). |
| S9  | Any amendment to S1; reported compliance-date extension (FSSAI letter of 25.06.2020) | No amendment found; FSSAI listing pages render by script; the 2020 press note's text could not be extracted (Q8). |

Not relevant: FSSAI notification No. 563 of 18.09.2026 (Central Advisory Committee membership).

### 2.4 Recheck (2026-12-21, revision 4)

S1, S2, S2a, S6, S3 and S4 were downloaded again from the URLs above over verified TLS
(HTTP 200, `application/pdf`). Every quotation in §3 was compared with the extracted text and
matches, including S1's dates (notification of 26 July 2019, gazette No. 278, compliance by
1 July 2020). S2 Version IX Reg 1(3) reads: "They shall come into force on 1st July, 2027 subject
to a minimum transition period of 365 days … vide Direction F.No.SS-GOSP08(MISC)/1/2025-Standard-FSSAI
dated 6th January 2026" (Q10). S5 (IFSA) again failed TLS verification (`SEC_E_UNTRUSTED_ROOT`)
and was not bypassed. S7–S9 were not re-read and stay unverified.

## 3. Findings

### 3.1 S1 (binding) sets no hour limits

S1 contains **no category × storage maximum hours and no hot- or cold-holding time limit**. Every
time rule is tied to expiry or shelf life. Exact wording:

- Reg 1(2): "Food Business Operator shall comply with all the provisions of these regulations by
  1st July, 2020."
- Reg 2(1)(b): "'food donor' means any person or food business operator who donates surplus
  food".
- Reg 2(1)(d): "'surplus food' means any leftover unused portions of safe food that have not been
  served to the customers".
- Reg 2(1)(e): "'surplus food distribution organisation' means any person or any organisation that
  collects surplus food from food donor and distributes directly to any person free of cost
  without any profit."
- Reg 4(3): "The food business operator shall not distribute unsafe food to any surplus food
  distribution organisation."
- Reg 4(4): "The surplus food shall be handed over … at a reasonable time before it gets spoiled
  or its expiry, as the case may be, so that the food is made available to needy persons for
  consumption within the shelf life of the food."
- Reg 5(3): "No surplus food distribution organisation shall distribute surplus food after the
  expiry of its shelf life."
- Reg 6(1): "The requirements for labeling of donated food depends on whether the food is in its
  original package or has been prepared as meal."
- Reg 6(2): "Donated pre-packed food shall bear its complete original label, including name of the
  item or food, manufacturer information, list of ingredients, and date of expiry."
- Reg 6(3): "Donated prepared food shall be labeled with the name of the food, the source of the
  food, the date of preparation and last date of consumption and also specify whether the food is
  vegetarian or non-vegetarian." "Last date of consumption" is not defined (Q11).
- Reg 6(4): "The information on the label shall not be masked in any manner."
- Reg 7: donor and distribution organisation "shall maintain the record of surplus food as
  specified in Schedule-II."
- Reg 10(2): "The Food Authority may also specify the time before the expiry, at which food shall
  be segregated." No such specification was found (Q1).
- Schedule I 1(1): surplus food "shall be safe and segregated in to perishable and
  non-perishable"; 1(3): stored "in hygienic condition at optimum temperature to ensure their
  safety"; 1(5): advance notice "so as to ensure a timely distribution and consumption of the food
  within its shelf life".
- Schedule I 2(1): containers "shall have the required date marking such as pick-up date and the
  use by date of food"; 2(3): "distributed or served to the needy before the expiry of surplus food
  or until food is fit for human consumption, as the case may be"; 2(6): "The temperature in the
  refrigerator shall be maintained below 7oC."
- Schedule II (records kept by the donor **and** the distribution organisation): (1) name and
  address of the food donor organisation; (2) name and address of the distribution organisation;
  (3) donation date; (4) name of the food product (item); (5) batch number; (6) date of
  manufacturing; (7) best before date or expiry date; (8) quantity donated; (9) temperature of
  food; (10) quantity distributed; (11) area where distributed; (12) date of distribution.
- No provision gives donors or platforms legal immunity. FSSAI's 2019 press release speaks of
  protecting good-faith donors, but the regulation text contains no liability provision (Q13).

### 3.2 Use by and Best before (S2, binding)

- Reg 2(1)(u): "'Use by' or 'expiry' means the date, which signifies the end of the estimated
  period under any stated storage conditions, after which the product may not remain safe and the
  food product probably will not have the quality of safety attributes normally expected by the
  consumers and the food, shall not be sold or distributed for human consumption."
- Reg 2(1)(c): "'Best before date' means the date which signifies the end of the period under any
  stated storage conditions during which the food product shall remain fully marketable and shall
  retain any specific qualities for which tacit or express claims have been made, and beyond that
  date, the food may still be perfectly safe to consume, though, its quality may have diminished.
  However the product shall not be sold if any stage the product become unsafe."
- Reg 5(9): "A batch number or code number or lot number shall be declared on the label."
- Reg 5(10)(a): "'Date of manufacture or packaging' and 'Expiry/Use by' shall be declared on the
  label However expression 'Best before' may also be used as optional or additional information."
- Reg 5(10)(c): "In addition to the expiry or Use by, any special conditions for the storage of
  the food shall be declared on the label if the validity of the date depends thereon. If
  required, storage conditions after opening the pack may also be specified."
- Reg 5(10)(d): an Expiry date is not required for (i) fresh fruits and vegetables not peeled, cut
  or similarly treated; (ii) wine; (iii) alcoholic beverages with 10 % or more alcohol; (iv)
  vinegar; (v) sugar-boiled confectionery; (vi) food-grade salt for industrial use; (vii) solid
  sugars; (viii) chewing gum and bubble gum.

**Consequences:**

- Best before is a quality date and is **never** a safety date or a substitute for Use by.
- A compliant pre-packaged food carries an Expiry/Use-by date unless it is on the 5(10)(d) list.
- The Use-by date is a **legal ceiling valid only under the label's stated storage conditions**
  (5(10)(c)). It is not evidence that a particular item is safe until that date, and it says
  nothing about an opened pack beyond any after-opening instruction on the label.

### 3.3 Allergens (S2 Reg 5(14), binding)

"The following foods and ingredients which are known to cause allergy shall be declared separately
as Contains…": (i) cereals containing gluten (wheat, rye, barley, oats, spelt or their hybridised
strains and products; declared as the name of the cereal, with the listed glucose-syrup,
maltodextrin and distillate exceptions); (ii) crustacean; (iii) milk and milk products; (iv) eggs
and egg products; (v) fish and fish products; (vi) peanuts, tree nuts and their products (declared
as Nut); (vii) soybeans and their products; (viii) sulphite at 10 mg/kg or more. Cross-contamination
may be declared as "May contain". Raw agricultural commodities are exempt. The list is identical in
S2 and S2a. Sesame and mustard are **not** on it and are not added.

Reg 8(4): prepared food served for immediate consumption must display "(b) information relating
to allergen; and (c) logo for veg or non-veg."

### 3.4 Time and temperature for prepared food

**S6, Schedule 4 Part V (binding; applies to "catering / food service establishments")**, exact
wording:

- Section VI "Special requirements for high risk foods", item 5, "Foods transported to point of
  sale from the point of cooking": "(1) Food should be reheated more than 74 oC before consumption.
  (2) Food should be consumed or served for consumption within 4 hours of reheating." Reheated
  food is not the donation scenario; not used.
- Section VI item 6, **"Foods with Gravy"**: "(1) Food products should not be stored at room
  temperature for more than 2 hours during display or sale. (2) For prolonged storage, foods should
  be stored in refrigerators or kept for hot holding at or above 60°C. (3) No water should be added
  after cooking/reheating/boiling."
- Section IV (transportation): "(3) Cooked food served hot should be kept at a temperature of at
  least 60 oC"; "(4) Cooked food to be served cold should be kept below 5 oC"; "(8) **All surplus
  food and unused thawed food should be discarded.**" (Q16).
- Section II item 3(f): "Food hot held at 60°c and cooled at 21°c within 2 hrs or cooled to 5°c in
  4 hours and thereafter refrigerated might be reheated." Cooling and reheating, not a holding
  limit.

Schedule 4 gives **no maximum duration** for hot-held (≥ 60 °C), refrigerated or frozen cooked food,
and none for rice, roti/bread, dry cooked dishes, sweets, unpackaged dairy or raw produce.

**Guidance (S3, S4), recorded but never used as a rule basis:**

- S3 §2.6.2(k) (Food Display): "Hot food being kept at a temperature below 65 oC must be consumed
  with 2 hours. If not, then must be reheated to 75 oC …". A display rule for hot food that has
  cooled; **not** a room-temperature shelf life (revision 1 error, withdrawn).
- S3 §2.6.2(l): cold food may be kept above 5 °C but below 10 °C "for up to 2 hours … only once."
- S3 HACCP annex: "Discard perishable food that have been held above 4C for more than four hours."
- S4: hot holding at 65 °C (non-vegetarian 70 °C); cold at 5 °C or below; frozen at −18 °C or below;
  during transport the same, "or transported within 2 hours of food preparation"; an ambiguous
  "max. 42 hrs" note for chilled food (Q5).
- S6 says hot holding at **60 °C**; S3 and S4 say **65 °C** (70 °C non-vegetarian). The binding
  value defines the storage term; the stricter guidance value may be shown as advice only.

## 4. Decisions

### D1. Rule values come only from cited binding evidence; missing evidence means no rule

- Every `FoodSafetyRule` carries `citations[]` (each `{ source, provision, publishedOn, url,
  binding }`) and `rationale`. At least one citation must be binding and must cover the exact
  category, storage condition and time basis. Guidance may be cited only in addition.
- Without an active rule for a pair, posting fails closed with `SAFETY_RULE_MISSING`.
- Candidate rules (§5.2) are **not seeded or activated** until the owner approves each one.
- No sample, placeholder or development rule set exists in any environment. Tests create their own
  fixture rules inside the test process; fixtures are never seeded into a database used outside
  tests.

### D2. Lists (shared constants, extensible)

**Approved categories (owner, 2026-12-20; unchanged):** `cooked_meal`, `bread_roti`, `rice_grains`
(cooked rice and grain dishes), `sweets_bakery`, `dairy`, `raw_produce`, `packaged_sealed`.

**Proposed change P1 — rejected (owner, 2026-12-26; §8 item 2).** ADR-0015 §8 item 2 (P1): Rejected
by owner on 2026-12-26. The existing seven approved food categories remain unchanged. `cooked_meal`
is retained and receives no rule under this proposal. Reconsideration requires Q15, Q16 and Q18 to
be resolved. The proposal, kept for the record (never added to any implementation list):
replace `cooked_meal` with `cooked_gravy_dish` (dal, curry, sabzi or other dish with gravy) and
`cooked_dry_dish` (cooked dishes without gravy). Reason: the only binding time provision found
names "Foods with Gravy" (S6 VI 6(1)); `cooked_meal` is broader, so no rule can cite it. Nothing is
stored yet, so no migration is needed. If P1 is rejected, C1 is withdrawn and `cooked_meal` keeps no
rule (as it now is).

- A mixed meal is entered as separate items; the strictest item governs.
- **Storage** (one per donation; items kept differently are posted as separate donations):
  `room_temperature`; `hot_held` (at or above 60 °C per S6; 65 °C, or 70 °C non-vegetarian, shown as
  guidance advice); `refrigerated` (5 °C or below, S6 Part V IV(4); S1 Sch I 2(6)'s "below 7 °C" is
  the distributor's refrigerator ceiling); `frozen` (−18 °C or below, guidance S4; no binding value
  found).
- **Units:** `kg`, `litres`, `pieces`, `plates`, `packets`.
- **Allergens:** the eight S2 Reg 5(14) groups: `gluten_cereals`, `crustacean`, `milk`, `egg`,
  `fish`, `nut`, `soy`, `sulphite`.
- **Allergen state per item:** `{ status: 'declared' | 'none' | 'unknown', items: [] }`. `declared`
  needs at least one allergen; `none` and `unknown` need an empty list. `unknown` is the form's
  initial value. Posting requires `declared` or `none` for every item (`ALLERGENS_REQUIRED`), so
  `unknown` is never stored on a donation.
- **Ingredient flags** (fixed in shared code for Phase 4; admin-managed from Phase 7): `meat`,
  `fish_seafood`, `egg`, `dairy`, `onion_garlic`, `chocolate_cocoa`, `grapes_raisins`,
  `artificial_sweetener`, `alcohol`, `caffeine`, `bones`, `high_salt`, `high_sugar`, `high_spice`;
  each `yes | no | unknown`, default `unknown`. Phase 4 does not use them and they make no safety
  claim. The Phase 7 vet-approved engine treats `unknown` as ineligible.
- Every list is a frozen shared array. Values may be added; stored values always stay valid.

### D3. Who may post (approved)

Role `donor`, verified email, not suspended. A donor owning a `food_business` organisation needs
it `verified` (403 `ORGANIZATION_NOT_VERIFIED`). A donor without an organisation posts as an
individual (S1 Reg 2(1)(b)). Phone verification stays deferred.

### D4. Service area (approved)

Inside India. When both `pilot.center` and `pilot.serviceRadiusKm` are set, the straight-line
distance must be within the radius (400 `OUTSIDE_SERVICE_AREA`). When either is unset, no radius
applies and none is invented; the admin settings page states this.

### D5. Photos (approved)

- 1–4 photos, each at most 5 MiB; JPEG or PNG detected from the bytes. HEIC/HEIF (from its `ftyp`
  brand) → `PHOTO_HEIC_NOT_SUPPORTED`; other types → `FILE_TYPE_NOT_ALLOWED`; undecodable →
  `IMAGE_INVALID`; none → `PHOTOS_REQUIRED`; more than 4 → `PHOTO_LIMIT`.
- Client resizes (longest edge 2048 px) and previews.
- Server re-encodes every photo with **`sharp`** (new dependency, added only at implementation):
  applies EXIF orientation, writes new pixels with **no metadata** (no EXIF, GPS, XMP, IPTC, text
  chunks; colour converted to sRGB), input limit 40 megapixels, output longest edge 2048 px. Only
  re-encoded bytes are stored. Trade-off: a native dependency with prebuilt libvips (sharp
  Apache-2.0, libvips LGPL-3.0) instead of a hand-written parser.
- Storage: the existing adapter with a `namespace`; private folder `annmitra/donation-photos`;
  keys and URLs never returned; streamed to the owner and admins only with the ADR-0014 headers and
  `Content-Disposition: inline`.

### D6. One multipart request; no editing after listing (approved)

A listing is created complete or not at all; no server-side drafts. Once listed it can only be
cancelled.

### D7. Statuses in Phase 4 (approved)

`listed → cancelled` (owner) and `listed → expired` (sweeper), both final in Phase 4, through the
shared state-machine helper with an audit entry in the same transaction. The sweeper's entry has no
request and needs D17 (approved 2026-12-24, Option A; audit rule implemented, expiry not yet wired
or scheduled).

### D8. Voice input (approved)

Per-field dictation for item name, notes and landmark only; Web Speech API in the active published
locale; mic rendered only when the API exists; a privacy notice that speech may be sent to the
browser vendor; no automatic form filling.

### D9. Safety declaration — `2026-12-v1` set (college project, 2026-12-25); not legal approval

**Owner decision (2026-12-25, Q13).** For this college-level academic project, version
**`2026-12-v1`** is the following text, exactly (SHA-256
`dccc104a4e51e15e3ff720743fafb8b777c77c734edd26adc9b3c6fb190390bb`, pinned in
`shared/tests/unit/donations-domain.test.js`):

> I confirm that I am authorised to donate this food and that the information I have provided is
> accurate to the best of my knowledge. I have handled, stored and packed the food hygienically.
> The food has not been served, returned from a plate or knowingly contaminated. I have disclosed
> its preparation time, storage conditions, ingredients and known allergens accurately. I
> understand that AnnMitra records and guides food-safety checks but does not certify food as
> safe. I remain responsible for the information and food I provide.

It is not Option A or B below, which are kept as written. This is the owner's wording for a
student project, **not** legal approval, qualified Indian food-law review or FSSAI
certification; Q13, Q17 and Q19 remain open for any real pilot. The text lives in the frozen
shared map (`shared/src/donations/declarations.js`); the current version is the map's newest
entry. The donor sees the complete text before the acceptance checkbox, the listing stores the
accepted version and time (`declaration.version`, `acceptedAt`), and the server refuses any
other version with `DECLARATION_VERSION_INVALID`. Posting also needs an active, cited rule (D1):
with none, a new post is refused before admission with `SAFETY_RULE_MISSING` on `items`. Tests
pass a fixture version to the service inside the test process, as they do fixture rules (D1); no
environment setting can supply a declaration.

Original proposal (before 2026-12-25): version id `2026-12-v1` was reserved for whichever text
the owner approved, and the shared map stayed empty until then.

**Option A (owner's approved text, 2026-12-20, unchanged):**

> I confirm that the food has been prepared hygienically, stored under the conditions I have
> declared, is not leftover food from individual plates, and that I have accurately declared its
> ingredients and known allergens. I understand that AnnMitra does not inspect, test, certify or
> guarantee the safety of food. I am responsible for the accuracy of the information provided.

**Option B (proposed revision):**

> I confirm that, to the best of my knowledge, this food is safe and fit for people to eat. It has
> been prepared and handled hygienically, kept under the storage conditions I have declared, and
> has not been served to anyone, including as leftovers from plates. Any packaged items are
> unopened, carry their complete original label and are within their Use-by or Expiry date. I have
> accurately declared the ingredients and known allergens. I understand that AnnMitra does not
> inspect, test, certify or guarantee the safety of food. I am responsible for the accuracy of the
> information I provide.

**Clause-by-clause comparison:**

| Topic                          | Option A                                       | Option B                                                       | Cited requirement                                         | Observation                                                                                                     |
| ------------------------------ | ---------------------------------------------- | -------------------------------------------------------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Food is safe                   | Not stated                                     | "to the best of my knowledge, this food is safe and fit for people to eat" | S1 Reg 4(3); Sch I 1(1) "shall be safe"; Reg 2(1)(d) "safe food" | B records the donor's own statement. It is the donor's statement, not AnnMitra's; whether "to the best of my knowledge" weakens it is a legal question (Q19). |
| Hygiene                        | "prepared hygienically"                        | "prepared and handled hygienically"                            | S1 Sch I 1(2),(3)                                         | A's wording does not fit sealed packaged items the donor did not prepare (S1 Reg 6(1) distinguishes them).      |
| Storage                        | "stored under the conditions I have declared"  | "kept under the storage conditions I have declared"            | S1 Sch I 1(3)                                             | Equivalent.                                                                                                     |
| Not served                     | "not leftover food from individual plates"     | "has not been served to anyone, including as leftovers from plates" | S1 Reg 2(1)(d) "have not been served to the customers"   | A is narrower: food served to a buffet counter but never plated satisfies A and fails S1. B follows S1.         |
| Packaged items                 | Not stated                                     | unopened, complete original label, within Use-by or Expiry     | S1 Reg 5(3), 6(2), 6(4); S2 Reg 2(1)(u)                   | B covers them; "unopened" is AnnMitra policy (D10). With A, these are covered only by the per-item confirmations. |
| Ingredients and allergens      | accurately declared                            | accurately declared                                            | S2 Reg 5(14), 8(4)                                        | Equivalent.                                                                                                     |
| No certification by AnnMitra   | "does not inspect, test, certify or guarantee" | same                                                           | ADR-0011                                                  | Both keep the required sentence unchanged.                                                                      |
| Responsibility                 | "responsible for the accuracy of the information provided" | same, "I provide"                                  | —                                                         | Neither defines the extent of responsibility; legal effect unknown (Q13).                                       |

Both options: shown in full before submission; an unticked box blocks posting
(`DECLARATION_REQUIRED`); the donation stores `declaration { version, acceptedAt }` (server time);
each version's text is frozen and its SHA-256 pinned by a test; a change needs a new version id,
an ADR entry and owner approval; existing donations keep their version. Hindi and Punjabi texts
stay unpublished drafts (ADR-0009) and need legal review before publication (Q17). **Neither option
creates legal protection for donors or AnnMitra; legal review is required before the pilot
(§7).**

### D10. Packaged food and dates

For every `packaged_sealed` item the donor enters from the label:

| Field / check                       | Requirement                                                                                                     | Basis                                                         | Error                            |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | -------------------------------- |
| `useBy` (Use by / Expiry date)      | Required                                                                                                        | S1 Reg 6(2) "date of expiry"; S2 Reg 5(10)(a)                 | `USE_BY_DATE_REQUIRED`           |
| Use-by cut-off                      | The item's limit is **00:00 Asia/Kolkata at the start of its Use-by date** (stricter default, Q12). A Use-by date that has begun is refused. | S2 Reg 2(1)(u); S1 Reg 5(3)                                  | `USE_BY_DATE_PASSED`             |
| `bestBefore`                        | Optional; recorded only for S1 Sch II (7); **never** read by the validator or used in place of `useBy`          | S2 Reg 2(1)(c)                                                | —                                |
| Best-Before-only or date-exempt item | Refused; no override. Without a Use-by date the item fails `USE_BY_DATE_REQUIRED`. Covers S2 5(10)(d) items.   | S2 Reg 2(1)(c),(u), 5(10)(d); owner instruction                | `USE_BY_DATE_REQUIRED`           |
| `labelStorage`                      | Required: the storage condition stated on the label (`room_temperature` / `refrigerated` / `frozen`). Must equal the donation's `storage`. | S2 Reg 5(10)(c): the date's validity depends on stated storage | `PACKAGE_STORAGE_MISMATCH`       |
| `storedAsLabelled`                  | Required confirmation that the item has been kept as the label directs                                          | S2 Reg 5(10)(c)                                               | `PACKAGE_CONFIRMATION_REQUIRED`  |
| `unopened`                          | Required confirmation that the pack is unopened with its complete original label, unmasked. **AnnMitra policy**: S1 requires the complete original label (6(2), 6(4)), not literally an unopened pack; unopened is required because the label's Use-by assumes the stated, unopened storage. | S1 Reg 6(2), 6(4); S2 Reg 5(10)(c) (after-opening conditions) | `PACKAGE_CONFIRMATION_REQUIRED`  |
| `batchNumber`                       | Required, ≤ 40 characters                                                                                       | S2 Reg 5(9); S1 Sch II (5)                                    | `VALIDATION_ERROR` (`REQUIRED`)  |
| `manufacturedOn`                    | Optional                                                                                                        | S1 Sch II (6)                                                 | —                                |

The donation's `safeUntil` must be at or before the earliest packaged item's limit.

### D11. No extra minimum remaining time (approved)

`safeUntil` must be in the future; the pickup window must be valid and end on or before
`safeUntil`. Collection feasibility is Phase 5.

### D12. No admin donation management in Phase 4 (approved)

Admins manage food-safety rules only. The owner and admins can read a donation and its photos by
id. No admin list, search or action.

### D13. Rules apply at posting; changes are not retroactive

The validator snapshots the rules applied. **Phase 5 requirement:** before every offer, the listing
is re-checked against the active rules, so a withdrawn rule stops further allocation.

### D14. Rule versioning

Rules are never edited in place. A new version is created inactive (D16); activating it deactivates
the previous version in the same transaction. A partial unique index allows at most one active rule
per category × storage pair. Every change is audited with before and after.

### D15. Wording: AnnMitra never claims or implies food safety

| Concept                                           | Required wording (English)                                         | Never use                                                   |
| ------------------------------------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------- |
| `safeUntil` (whole listing)                       | "Donor-declared use-by time"                                       | "safe to eat for", "safe until", "safe time", "fresh until" |
| A packaged item's label date                      | "Label Use-by / Expiry date" (and, if entered, "Label Best before date (not used to decide eligibility)") | presenting Best before as a deadline                       |
| The validator's upper bound                       | "Latest time allowed by the cited rule"                            | "safe limit"                                                |
| Countdown                                         | "Time left until the donor-declared use-by time"; at zero "Donor-declared use-by time passed" | "safe time remaining", "expired food"                      |
| A pair without a rule                             | "Not accepted yet: no active rule for this food and storage"     | "unsafe", "rejected as unsafe"                              |
| Every listing, form and detail page               | "Donor-declared. AnnMitra does not inspect, test, certify or guarantee food safety." | "verified", "approved", "certified", "checked", "safe" about food |
| Post button                                       | "Post listing"                                                     | "find a collector" (Phase 5)                                |

The internal field and error-code names (`safeUntil`, `SAFE_UNTIL_*`) are kept for ARCHITECTURE §8
continuity; they are never shown to users. A client test checks the English locale for the
forbidden phrases.

### D16. Rule administration (approved 2026-12-21, §8 item 7; approves no rule)

- `POST /admin/food-safety-rules` and new versions create rules **inactive**.
- `POST /admin/food-safety-rules/:id/activate` activates a rule only if it has at least one binding
  citation (`CITATION_BINDING_REQUIRED`), the category is in the shared list, and the request
  carries `approvalReference` (1–200 characters naming the owner approval, e.g. "ADR-0015 §8 C2,
  approved 2027-01-15"; `APPROVAL_REFERENCE_REQUIRED`). It deactivates the previous active version
  in the same transaction and is audited `food_safety_rule.activated` with the reference. Software
  cannot check that the approval is genuine; the reference makes every activation traceable.
- Governance: an admin activates a rule only after the owner's approval is recorded in an ADR.
  Software records who activated it, when, and the approval reference.
- `scripts/seedReference.js` inserts only owner-approved rules, always **inactive**; activation is
  a separate admin action. Its data file is empty until an approval is recorded here; with no
  approved rule it inserts nothing. Creating, seeding or approving a rule never activates it.

### D17. Audit entries without an HTTP request (approved 2026-12-24, Option A; audit rule in place)

The approved audit service ([PHASE-1.md](../phases/PHASE-1.md) §6;
`server/src/modules/audit/audit.service.js`, `AUDIT_SYSTEM_IP`) requires a client IP on every entry
and accepts the sentinel `ip: 'system'` only for `admin.seeded`. That behaviour stays unchanged
unless this decision is approved. Two
Phase 4 writers have no request: the sweeper (`donation.expired`, D7) and the seed script
(`food_safety_rule.created`). **Proposed:** allow `ip: 'system'` with no actor for exactly these
two actions, enforced in `buildAuditEntry` with tests like `admin.seeded`'s; every other action is
unchanged. Without approval, the seed script is dropped (rules are created only through the admin
API) and the sweeper is not built: automatic expiry is never shipped without its audit entry, so
D7's `listed → expired` stays blocked until this is decided. Alternatives and their Phase 5 effect: [PHASE-4-PLAN.md](../phases/PHASE-4-PLAN.md) §7.1.

**Owner decision (2026-12-24): approved, Option A** of PHASE-4-PLAN §7.1. The allowlist for
`ip: 'system'` with no actor is exactly `admin.seeded`, `donation.expired` and
`food_safety_rule.created`; every other action keeps requiring a valid client IP, and system writes
are never attributed to a seeded user or a loopback IP (option D stays rejected). Owner
clarification (2026-12-24): for all three actions, an entry with `ip: 'system'` must have no actor,
and `buildAuditEntry` is to reject one that supplies an actor; entries with a real client IP keep
today's rules. The proposal text above is kept as written.

**Implementation (2026-12-24).** The audit rule is implemented as PHASE-4-PLAN §47.1:
`AUDIT_SYSTEM_IP_ACTIONS` holds exactly the three actions, `buildAuditEntry` rejects a `'system'`
entry with an actor (`SYSTEM_ACTOR_NOT_ALLOWED`), every other action still gets `INVALID_IP`, and
real client IPs are unchanged. `expireOne` now succeeds with the real audit service, but nothing
calls it: expiry is still not wired or scheduled, and the sweeper and seed script are neither built
nor scheduled.

## 5. Consolidated table

All rules are **inactive and unseeded**. "Candidate" means proposed for separate approval. "None"
means posting fails closed with `SAFETY_RULE_MISSING`.

### 5.1 Every category × storage combination

| Category                                      | Storage                     | Evidence found                                                                                          | Rule                                       | Status                         | Open question  |
| --------------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------ | -------------- |
| `cooked_meal` (approved category)             | any                         | No binding time for this broad category                                                                 | None                                       | Unsupported                    | Q7             |
| `cooked_gravy_dish` (P1 rejected 2026-12-26)     | `room_temperature`          | **S6** Sch 4 Part V VI 6(1): "should not be stored at room temperature for more than 2 hours during display or sale" | **C1**                                     | Withdrawn 2026-12-26 (P1 rejected) | Q15, Q16, Q18  |
| `cooked_gravy_dish` (P1 rejected 2026-12-26)     | `hot_held`                  | S6 VI 6(2): hot holding at or above 60 °C for "prolonged storage"; **no duration**                       | None                                       | Unsupported                    | Q4             |
| `cooked_gravy_dish` (P1 rejected 2026-12-26)     | `refrigerated`, `frozen`    | S6 VI 6(2): refrigerate for prolonged storage; **no duration**                                          | None                                       | Unsupported                    | Q5             |
| `cooked_dry_dish` (P1 rejected 2026-12-26)       | any                         | No binding time                                                                                          | None                                       | Unsupported                    | Q7             |
| `rice_grains` (cooked)                        | any                         | No binding time; S3 §2.6.2(k) is display guidance (revision 1 R2 withdrawn)                              | None                                       | Unsupported                    | Q7             |
| `bread_roti`                                  | any                         | None found                                                                                               | None                                       | Unsupported (owner instruction) | Q7            |
| `sweets_bakery`                               | any                         | S6 VI 2: confectionery refrigerated with expiry labels, no duration; S3 §2.6.2(m): no hours              | None                                       | Unsupported                    | Q7             |
| `dairy` (unpackaged)                          | any                         | No binding time for donated dairy                                                                        | None                                       | Unsupported                    | Q7             |
| `raw_produce`                                 | any                         | S2 Reg 5(10)(d)(i) exempts it from expiry dating; no duration                                            | None                                       | Unsupported                    | Q6             |
| `packaged_sealed` with Use-by/Expiry          | `room_temperature`          | S2 Reg 2(1)(u), 5(10)(a),(c); S1 Reg 5(3), 6(2), 6(4)                                                    | **C2**                                     | Candidate; recommended: hold   | Q12, Q13       |
| `packaged_sealed` with Use-by/Expiry          | `refrigerated`              | As C2                                                                                                    | **C3**                                     | Candidate; recommended: hold   | Q12, Q13, Q20  |
| `packaged_sealed` with Use-by/Expiry          | `frozen`                    | As C2                                                                                                    | **C4**                                     | Candidate; recommended: hold   | Q12, Q13, Q20  |
| `packaged_sealed`                             | `hot_held`                  | Not a meaningful combination                                                                             | None                                       | Unsupported                    | —              |
| `packaged_sealed`, Best before only           | any                         | S2 Reg 2(1)(c): quality date, not safety                                                                 | None (D10)                                 | Unsupported                    | Q6             |
| `packaged_sealed`, date-exempt (S2 5(10)(d))  | any                         | Exempt from expiry dating; no donation-specific evidence                                                 | None (D10)                                 | Unsupported                    | Q6             |

### 5.2 Candidate rules (each needs separate approval; none active, none seeded)

| #   | Category × storage                       | Basis                                  | Limit                                              | Binding source and exact provision                                                                                                                                                                                       | Publication / version                                       | Rationale                                                                                                                       | Limits of the evidence / blockers                                                                                                                                                                                                                    |
| --- | ---------------------------------------- | -------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1  | `cooked_gravy_dish` × `room_temperature` | hours since `preparedAt`               | 2 h                                                | S6: FSS (Licensing and Registration of Food Businesses) Regulations, 2011, Schedule 4, Part V, section VI "Special requirements for high risk foods", item 6 "Foods with Gravy", sub-item (1)                              | Compendium Version III, 04.12.2026                          | The only binding text naming a category, storage condition and time. Counting from `preparedAt` is never more lenient.        | **Withdrawn (2026-12-26)**: P1 rejected (§8 items 2–3). **Cannot be activated while unresolved:** worded "should"; written for catering/food-service "during display or sale", not for donation or individual donors (Q15); conflicts with S6 IV(8) "surplus food should be discarded" (Q16); "gravy" undefined (Q18); needs P1. |
| C2  | `packaged_sealed` × `room_temperature`   | label Use-by / Expiry                  | Start of the Use-by date, Asia/Kolkata (Q12)       | S2 Reg 2(1)(u) (no sale or distribution after Use by), 5(10)(a) (Use by mandatory), 5(10)(c) (validity depends on stated storage); S1 Reg 5(3), 6(2), 6(4)                                                                 | S2 Version IX 04.12.2026 (= S2a Version III 01.07.2022); S1 Gazette No. 278, 30.07.2019 | Distribution after Use by is prohibited; the date applies only under the label's storage condition.                             | A legal ceiling, not proof of safety. Relies on donor-entered label data, the label-storage match and the unopened / stored-as-labelled confirmations (D10).                                                                                         |
| C3  | `packaged_sealed` × `refrigerated`       | as C2                                  | as C2                                              | as C2                                                                                                                                                                                                                    | as C2                                                       | as C2                                                                                                                           | as C2; additionally the donor's cold chain since purchase is unverifiable (Q20).                                                                                                                                                                     |
| C4  | `packaged_sealed` × `frozen`             | as C2                                  | as C2                                              | as C2                                                                                                                                                                                                                    | as C2                                                       | as C2                                                                                                                           | as C3. Many frozen products carry Best before only; those stay refused.                                                                                                                                                                              |

**Operational effect:** with no approval, nothing can be posted. With P1 rejected and C1 withdrawn
(2026-12-26) and C2–C4 held (owner, 2026-12-26), nothing can be posted in any deployed environment;
only in-process test fixtures exercise posting. If C2–C4 are later approved and activated, sealed packaged
food with a Use-by date can be posted before that date begins. Cooked food of any kind, rice, roti,
sweets, dairy and produce cannot be posted. C1 (withdrawn 2026-12-26) would have added only gravy
dishes at room temperature within 2 hours of preparation; reconsidering it needs P1 reconsidered,
which requires Q15, Q16 and Q18.

## 6. Unresolved regulatory and legal questions

| #   | Question                                                                                                                                                                                                                            | Effect until resolved                                                                       |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Q1  | FSSAI has not specified (as far as found) the S1 Reg 10(2) time before expiry at which food is segregated.                                                                                                                           | No such rule.                                                                               |
| Q2  | IFSA guidance (S5) unverified (TLS). The owner may supply an official copy for review.                                                                                                                                               | Not used.                                                                                   |
| Q4  | No verified maximum hot-holding duration.                                                                                                                                                                                            | `hot_held` refused for every category.                                                      |
| Q5  | No verified storage duration for refrigerated or frozen cooked food; S4 "max. 42 hrs" is ambiguous guidance.                                                                                                                         | Refused.                                                                                    |
| Q6  | Whether Best-before-only items, S2 5(10)(d) date-exempt items and raw produce can be accepted, and on what independently verified basis.                                                                                            | Refused, no override.                                                                       |
| Q7  | No binding time limit for cooked meals generally, dry dishes, rice, roti/bread, sweets, unpackaged dairy.                                                                                                                            | Refused.                                                                                    |
| Q8  | S1 amendments: none found; listing pages render by script; the reported 2020 extension letter is unverified (S9).                                                                                                                    | Treat S1 as unamended; manual recheck before the pilot.                                     |
| Q10 | S2 amendments S7/S8 unverified; S2 Version IX Reg 1(3) (in force 1 July 2027, Direction F.No.SS-GOSP08(MISC)/1/2025-Standard-FSSAI of 06.01.2026) is unclear against the 2022 compliance date. The cited provisions are identical in Version III (in force since 01.07.2022).                             | No effect on cited provisions; manual recheck before the pilot.                             |
| Q11 | S1 Reg 6(3) "last date of consumption" is undefined.                                                                                                                                                                                 | Mapped to the donor-declared `safeUntil`.                                                   |
| Q12 | Whether a date-only Use-by date is valid through the end of that date.                                                                                                                                                               | **Decided (owner, 2026-12-22): `start_of_day`**: limit at the **start** of the Use-by date (Asia/Kolkata). |
| Q13 | **Legal:** AnnMitra's duties under S1 (e.g. holding Schedule II records for donors and NGOs); whether a donor declaration and the no-certification disclaimer are adequate under food and consumer-protection law; S1 has no liability shield. | Pilot blocker (§7).                                                                         |
| Q15 | **Legal:** the force of Schedule 4 items worded "should", and whether a Part V catering provision "during display or sale" may be applied to donated food and to individual donors.                                                  | C1 cannot be activated.                                                                     |
| Q16 | **Legal:** S6 Part V IV(8) "All surplus food … should be discarded" appears to conflict with S1 (later, specific, enables donation). Which governs catering donors?                                                                   | Pilot blocker (§7); no Phase 4 behaviour depends on it.                                     |
| Q17 | **Legal:** declaration language and sign-off for translated declarations.                                                                                                                                                            | English only until hi/pa are published.                                                     |
| Q18 | Scope of "foods with gravy" (dal, sambar, curry, kadhi?).                                                                                                                                                                            | Only relevant if P1 and C1 are approved.                                                    |
| Q19 | **Legal:** whether a donor statement that food is safe "to the best of my knowledge" (Option B) is appropriate, or whether no safety statement (Option A) is preferable.                                                              | Neither option is published.                                                                |
| Q20 | Whether refrigerated or frozen packaged items from individual donors (unverifiable cold chain) should be accepted even with a Use-by date.                                                                                           | **Undecided** (owner, 2026-12-26). C3 and C4 are held, not rejected; a separate owner decision on Q20 is needed before they can be reconsidered. |

## 7. Consequences and pilot blockers

- Phase 4 can be built and tested with in-process fixture rules; the sweeper and seed script also
  need D17. No deployed environment can accept a listing until a rule is approved and activated.
  The declaration `2026-12-v1` is set (D9), and a deployed pilot also needs its legal review
  (blocker 1).
- Even with every candidate approved, most cooked food cannot be posted. This is intentional
  (fail closed).
- `sharp` is added to the server at implementation.
- On acceptance, ARCHITECTURE §6, §8, §11 and §12 are updated and ADR-0011's status is changed.

**CEC Landran pilot blockers (in addition to ADR-0014's ClamAV and live-Cloudinary items).**
**Confirmed by the owner on 2026-12-26 as all mandatory (§8 item 9); confirming them satisfies
none.**

1. **Legal review** by a qualified Indian food-law adviser of Q13, Q15, Q16, Q17 and Q19, the chosen
   declaration and the disclaimer wording. The pilot does not start without its written outcome.
2. Manual recheck of amendments to S1 and S2 (Q8, Q10) and of IFSA guidance if obtained (Q2).
3. At least one owner-approved rule, activated with its approval reference (D16), and a current
   declaration version (`2026-12-v1`, D9), legally reviewed under blocker 1.

## 8. Approvals needed

Owner decisions recorded in this table: item 1 (documentation only, approved 2026-12-21), item 5
(declaration `2026-12-v1`, a college-project choice, 2026-12-25; not legal approval), item 6
(approved 2026-12-22), item 7 (D16, approved 2026-12-21), item 8 (D17, Option A, approved
2026-12-24), item 2 (P1, rejected 2026-12-26), item 3 (C1, withdrawn as a consequence), item 4
(C2–C4, each held 2026-12-26) and item 9 (pilot blockers, confirmed 2026-12-26), each shown in its
recommendation cell; see also the owner-decisions list at the top of this record. Every row now has
an owner decision; a hold or a confirmation approves no rule and satisfies no blocker. Approving
one item approves nothing beyond that row. "Evidence or review needed" names the evidence or review
an item still requires, or, for an approved item, what would be needed to relax the approved choice.



| #   | Item                       | Options                                                                                              | Proposed recommendation (pending)                                                                      | Evidence or review needed                                          | Blocked until decided                                              |
| --- | -------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| 1   | This record and PHASE-4.md | approve / revise                                                                                     | **Approved (owner, 2026-12-21): documentation only**; not legal approval, not launch authorisation     | None for the design                                                | All Phase 4 implementation; ARCHITECTURE updates; `sharp`          |
| 2   | P1 category change         | approve (adds `cooked_gravy_dish`, `cooked_dry_dish`, removes `cooked_meal`) / reject (C1 withdrawn) | **Rejected (owner, 2026-12-26)**: the seven approved categories are unchanged; `cooked_meal` is retained with no rule | Q15, Q16, Q18 resolved, to reconsider | Nothing (category list final as approved) |
| 3   | C1                         | keep as blocked candidate / withdraw                                                                 | **Withdrawn (2026-12-26)**, as a consequence of item 2 (D2) | Q15, Q16, Q18 (legal)                                              | Nothing (cooked food stays refused) |
| 4   | C2, C3, C4 (each)          | approve / reject / hold                                                                              | **Held (owner, 2026-12-26)**: C2, C3 and C4 each held; inactive and unseeded until the Q13 legal review and Q8/Q10 rechecks are complete | C2–C4: Q13 legal review, Q8/Q10 recheck; C3, C4 also Q20 cold chain | Any deployed posting                                               |
| 5   | Declaration                | Option A / Option B / other text                                                                     | **Set (owner, 2026-12-25): `2026-12-v1`**, for a college-level academic project; not legal approval or FSSAI certification | Q13, Q17, Q19 (legal), before any real pilot                       | Posting also needs an active rule (none is active)                 |
| 6   | Q12 Use-by cut-off         | start of the Use-by date / end of it | **Approved (owner, 2026-12-22): `start_of_day`**, 00:00 Asia/Kolkata at the start of the Use-by date | Only to relax it (legal or FSSAI clarification)                    | Final validator behaviour (already built this way)                 |
| 7   | D16 rule administration    | approve / revise                                                                                     | **Approved (owner, 2026-12-21)**: inactive default, separate activation, citation, approval ref, audit | None                                                               | Rule administration and seeding design                             |
| 8   | D17 audit system context   | approve / reject (seed script dropped; sweeper not built)                                     | **Approved (owner, 2026-12-24): Option A**, exactly `admin.seeded`, `donation.expired`, `food_safety_rule.created`, with no actor; audit rule implemented 2026-12-24, expiry not wired | None (changes approved Phase 1 audit behaviour)                    | Sweeper and seed script implementation                             |
| 9   | §7 pilot blockers          | confirm / revise                                                                                     | **Confirmed (owner, 2026-12-26)**: all mandatory; confirming satisfies none of them | Legal review; amendment and IFSA rechecks                          | CEC Landran pilot                                                  |
