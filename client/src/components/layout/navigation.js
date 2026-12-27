import { ROLES } from '@annmitra/shared';

/** Navigation per role. Navigation only: the server authorises every request (ADR-0003). */
export function navigationFor(role) {
  const items = [{ to: '/', key: 'nav.dashboard', end: true }];
  if (role === ROLES.DONOR) items.push({ to: '/donations/new', key: 'nav.postFood' });
  if ([ROLES.NGO, ROLES.PARTNER, ROLES.DONOR].includes(role)) {
    items.push({ to: '/organization', key: 'nav.organization' });
  }
  if (role === ROLES.DONOR) items.push({ to: '/donations/mine', key: 'nav.myDonations' });
  if (role === ROLES.NGO) items.push({ to: '/offers', key: 'nav.offers' });
  if (role === ROLES.VOLUNTEER) items.push({ to: '/verification', key: 'nav.verification' });
  if (role === ROLES.ADMIN) {
    items.push({ to: '/admin/verifications', key: 'nav.adminVerifications' });
    items.push({ to: '/admin/food-safety-rules', key: 'nav.adminFoodSafetyRules' });
    items.push({ to: '/admin/allocation', key: 'nav.adminAllocation' });
    items.push({ to: '/admin/settings', key: 'nav.adminSettings' });
  }
  items.push({ to: '/profile', key: 'nav.profile' });
  items.push({ to: '/sessions', key: 'nav.sessions' });
  items.push({ to: '/security', key: 'nav.security' });
  return items;
}
