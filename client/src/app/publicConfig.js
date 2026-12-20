import { useQuery } from '@tanstack/react-query';
import { apiRequest } from '../lib/api.js';

/** `GET /config/public`: published locales and pilot settings (PHASE-3 §5). */
export function usePublicConfig() {
  return useQuery({
    queryKey: ['publicConfig'],
    queryFn: () => apiRequest('/config/public', { auth: false }),
    staleTime: 5 * 60_000,
  });
}
