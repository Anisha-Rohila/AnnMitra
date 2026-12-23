import { createStorage } from '../../config/storage.js';
import { USE_BY_CUTOFF } from './donation.domain.js';
import { createPhotoSlots } from './photoSlots.js';
import { createSharpPhotoProcessor } from './sharpPhotoProcessor.js';

/**
 * What `server.js` passes as `createApp({ donations })` (PHASE-4-PLAN §20.3, §40): private
 * `donation-photos` storage (patch 5), the real `sharp` pipeline, and the approved Use-by
 * cut-off (ADR-0015 Q12), and the process's one set of photo limits (C1), which `server.js` closes
 * on shutdown. Declarations, rules, audit, clock and pilot settings are deliberately
 * not here: `app.js` fixes them, so posting stays closed until a declaration version is approved
 * and a cited rule is active.
 *
 * @param {object} config the parsed environment (`parseEnv`)
 * @returns {{ photoStore: object, processPhoto: Function, useByCutoff: string,
 *   photoSlots: ReturnType<typeof createPhotoSlots> }}
 */
export function createDonationDependencies(config) {
  return {
    photoStore: createStorage(config, { namespace: 'donation-photos' }),
    processPhoto: createSharpPhotoProcessor(),
    useByCutoff: USE_BY_CUTOFF,
    photoSlots: createPhotoSlots(),
  };
}
