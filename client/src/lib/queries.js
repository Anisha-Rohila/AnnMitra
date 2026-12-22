import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiRequest } from './api.js';
import { setUser, useAuthStore } from '../stores/authStore.js';

/**
 * The signed-in user's full profile (`GET /users/me`). It also refreshes the user held in the
 * auth store, so a confirmation in another tab shows up when this tab is focused again.
 */
export function useProfile() {
  const signedIn = useAuthStore((state) => state.status === 'signedIn');
  const query = useQuery({
    queryKey: ['me'],
    queryFn: () => apiRequest('/users/me').then((body) => body.profile),
    enabled: signedIn,
  });
  useEffect(() => {
    if (query.data) setUser(query.data);
  }, [query.data]);
  return query;
}

/** The caller's organisation, or null when none exists yet. */
export function useOrganization(enabled = true) {
  return useQuery({
    queryKey: ['organization'],
    queryFn: () => apiRequest('/organizations/me').then((body) => body.organization),
    enabled,
  });
}
