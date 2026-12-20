import { describe, expect, it } from 'vitest';
import {
  ORGANIZATION_TYPES,
  REQUIRED_DOCUMENTS_BY_TYPE,
  SUPPORTED_LOCALES,
  SYSTEM_CONFIG_DEFINITIONS,
  SYSTEM_CONFIG_KEYS,
  adminOrganizationListQuerySchema,
  createOrganizationSchemaFor,
  organizationDocumentKindSchema,
  organizationTypeForUser,
  updateOrganizationSchemaFor,
  updateProfileSchema,
  updateSystemConfigSchema,
  verificationDecisionSchema,
  volunteerDocumentKindSchema,
} from '../../src/index.js';
import { issuesOf, parseOk } from './helpers.js';

const address = { line1: '12 Main Road', city: 'Landran', state: 'Punjab', postalCode: '140307' };
const location = { lat: 30.68, lng: 76.61 };
const ngo = {
  name: 'Annapurna Seva Trust',
  registrationNo: 'PB/2019/0042',
  address,
  location,
  dailyCapacityServings: 300,
  beneficiaryCount: 120,
  dietaryAccepts: ['veg'],
};

describe('updateProfileSchema', () => {
  it('accepts a partial update and normalises the phone', () => {
    expect(parseOk(updateProfileSchema, { phone: '+91 98765-43210' })).toEqual({
      phone: '+919876543210',
    });
  });

  it('rejects an empty update and unknown fields', () => {
    expect(issuesOf(updateProfileSchema, {})).toContain(':EMPTY_UPDATE');
    expect(issuesOf(updateProfileSchema, { email: 'x@example.org' }).length).toBeGreaterThan(0);
  });

  it('allows clearing location and capacity with null, but only inside India', () => {
    expect(parseOk(updateProfileSchema, { location: null, vehicleCapacityKg: null })).toEqual({
      location: null,
      vehicleCapacityKg: null,
    });
    expect(issuesOf(updateProfileSchema, { location: { lat: 51.5, lng: -0.12 } }).join()).toMatch(
      /LOCATION_INVALID/,
    );
  });

  it('caps vehicle capacity and requires an integer', () => {
    expect(issuesOf(updateProfileSchema, { vehicleCapacityKg: 501 }).length).toBeGreaterThan(0);
    expect(issuesOf(updateProfileSchema, { vehicleCapacityKg: 2.5 }).length).toBeGreaterThan(0);
    expect(parseOk(updateProfileSchema, { vehicleCapacityKg: 40 })).toEqual({
      vehicleCapacityKg: 40,
    });
  });
});

describe('organisation schemas by type', () => {
  it('maps roles to organisation types', () => {
    expect(organizationTypeForUser({ role: 'ngo' })).toBe(ORGANIZATION_TYPES.NGO);
    expect(organizationTypeForUser({ role: 'donor' })).toBe(ORGANIZATION_TYPES.FOOD_BUSINESS);
    expect(organizationTypeForUser({ role: 'partner', partnerType: 'compost' })).toBe(
      ORGANIZATION_TYPES.COMPOST,
    );
    expect(organizationTypeForUser({ role: 'volunteer' })).toBeNull();
    expect(organizationTypeForUser({ role: 'admin' })).toBeNull();
  });

  it('an NGO needs capacity, beneficiaries and dietary acceptance', () => {
    const schema = createOrganizationSchemaFor(ORGANIZATION_TYPES.NGO);
    expect(parseOk(schema, ngo)).toMatchObject({
      name: 'Annapurna Seva Trust',
      dietaryAccepts: ['veg'],
    });
    const { dailyCapacityServings, beneficiaryCount, dietaryAccepts, ...rest } = ngo;
    const issues = issuesOf(schema, rest).join();
    expect(issues).toMatch(/dailyCapacityServings/);
    expect(issues).toMatch(/beneficiaryCount/);
    expect(issues).toMatch(/dietaryAccepts/);
    expect(dailyCapacityServings && beneficiaryCount && dietaryAccepts).toBeTruthy();
  });

  it('a food business needs a 14-digit FSSAI number and may not send NGO fields', () => {
    const schema = createOrganizationSchemaFor(ORGANIZATION_TYPES.FOOD_BUSINESS);
    const business = { name: 'Dhaba', fssaiNo: '12345678901234', address, location };
    expect(parseOk(schema, business)).toMatchObject({ fssaiNo: '12345678901234' });
    expect(issuesOf(schema, { ...business, fssaiNo: '1234' }).join()).toMatch(
      /FSSAI_NUMBER_INVALID/,
    );
    expect(issuesOf(schema, { ...business, beneficiaryCount: 3 }).join()).toMatch(
      /FIELD_NOT_ALLOWED/,
    );
  });

  it('a partner may not enable self pickup', () => {
    const schema = createOrganizationSchemaFor(ORGANIZATION_TYPES.COMPOST);
    const partner = { name: 'Green Earth', registrationNo: 'PB/2020/7', address, location };
    expect(parseOk(schema, partner)).toMatchObject({ name: 'Green Earth' });
    expect(issuesOf(schema, { ...partner, selfPickupEnabled: true }).join()).toMatch(
      /FIELD_NOT_ALLOWED/,
    );
  });

  it('updates are partial, reject empty bodies, and let optional fields be cleared', () => {
    const schema = updateOrganizationSchemaFor(ORGANIZATION_TYPES.NGO);
    expect(parseOk(schema, { beneficiaryCount: 150 })).toEqual({ beneficiaryCount: 150 });
    expect(parseOk(schema, { fssaiNo: null })).toEqual({ fssaiNo: null });
    expect(issuesOf(schema, {})).toContain(':EMPTY_UPDATE');
    expect(issuesOf(schema, { name: null }).length).toBeGreaterThan(0);
  });

  it('rejects a postal code that is not an Indian PIN', () => {
    const schema = createOrganizationSchemaFor(ORGANIZATION_TYPES.NGO);
    expect(
      issuesOf(schema, { ...ngo, address: { ...address, postalCode: '012345' } }).join(),
    ).toMatch(/POSTAL_CODE_INVALID/);
  });
});

describe('documents and decisions', () => {
  it('required documents exist for every organisation type and are valid kinds', () => {
    for (const type of Object.values(ORGANIZATION_TYPES)) {
      expect(REQUIRED_DOCUMENTS_BY_TYPE[type].length).toBeGreaterThan(0);
      for (const kind of REQUIRED_DOCUMENTS_BY_TYPE[type])
        parseOk(organizationDocumentKindSchema, { kind });
    }
    expect(volunteerDocumentKindSchema.safeParse({ kind: 'government_id' }).success).toBe(true);
    expect(volunteerDocumentKindSchema.safeParse({ kind: 'fssai_licence' }).success).toBe(false);
  });

  it('a rejection needs a reason; a verification takes none', () => {
    expect(parseOk(verificationDecisionSchema, { decision: 'verify' })).toEqual({
      decision: 'verify',
    });
    expect(issuesOf(verificationDecisionSchema, { decision: 'reject' }).join()).toMatch(
      /REASON_REQUIRED/,
    );
    expect(
      issuesOf(verificationDecisionSchema, { decision: 'reject', reason: '   ' }).join(),
    ).toMatch(/REASON_REQUIRED/);
    expect(
      issuesOf(verificationDecisionSchema, { decision: 'verify', reason: 'x' }).join(),
    ).toMatch(/FIELD_NOT_ALLOWED/);
    expect(issuesOf(verificationDecisionSchema, { decision: 'approve' }).join()).toMatch(
      /DECISION_INVALID/,
    );
  });

  it('the admin list query defaults to pending, page 1', () => {
    expect(parseOk(adminOrganizationListQuerySchema, {})).toMatchObject({
      status: 'pending',
      page: 1,
    });
    expect(issuesOf(adminOrganizationListQuerySchema, { page: '0' }).join()).toMatch(
      /PAGE_INVALID/,
    );
    expect(issuesOf(adminOrganizationListQuerySchema, { status: 'everything' }).join()).toMatch(
      /STATUS_INVALID/,
    );
  });
});

describe('system settings (ARCHITECTURE §10)', () => {
  it('every default satisfies its own schema', () => {
    for (const key of SYSTEM_CONFIG_KEYS) {
      const definition = SYSTEM_CONFIG_DEFINITIONS[key];
      expect(definition.schema.safeParse(definition.default).success, key).toBe(true);
    }
  });

  it('published locales always include English, in supported order', () => {
    const schema = SYSTEM_CONFIG_DEFINITIONS['i18n.publishedLocales'].schema;
    expect(schema.safeParse(['hi']).success).toBe(false);
    expect(parseOk(schema, ['pa', 'en'])).toEqual(SUPPORTED_LOCALES.filter((l) => l !== 'hi'));
  });

  it('the update body is { value } (unknown keys are dropped, like every body schema)', () => {
    expect(parseOk(updateSystemConfigSchema, { value: 5 })).toEqual({ value: 5 });
    expect(parseOk(updateSystemConfigSchema, { value: 5, extra: 1 })).toEqual({ value: 5 });
    expect(updateSystemConfigSchema.safeParse({}).success).toBe(false);
  });

  it('the animal tier stays off and read-only (ADR-0011)', () => {
    expect(SYSTEM_CONFIG_DEFINITIONS['animalTier.enabled']).toMatchObject({
      default: false,
      readOnly: true,
    });
  });
});
