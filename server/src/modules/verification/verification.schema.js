import mongoose from 'mongoose';
import {
  ALL_VERIFICATION_STATUSES,
  DOCUMENT_MIME_TYPES,
  INDIA_BOUNDS,
  REASON_MAX_LENGTH,
  VERIFICATION_STATUS,
  VALIDATION_CODES,
} from '@annmitra/shared';

/*
 * Mongoose sub-schemas shared by Organization (`verification`) and volunteer users
 * (`idVerification`), PHASE-3 §6.
 */

/** One uploaded document. `storageKey` is internal and never sent to a client. */
export const documentSchema = new mongoose.Schema(
  {
    kind: { type: String, required: true },
    storageKey: { type: String, required: true },
    fileName: { type: String, required: true, maxlength: 120 },
    mimeType: { type: String, required: true, enum: DOCUMENT_MIME_TYPES },
    size: { type: Number, required: true, min: 1 },
    sha256: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
    uploadedAt: { type: Date, required: true },
  },
  { _id: true },
);

export const verificationSchema = new mongoose.Schema(
  {
    status: {
      type: String,
      enum: ALL_VERIFICATION_STATUSES,
      default: VERIFICATION_STATUS.UNSUBMITTED,
      required: true,
    },
    documents: { type: [documentSchema], default: [] },
    submittedAt: { type: Date },
    reviewedAt: { type: Date },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    rejectionReason: { type: String, maxlength: REASON_MAX_LENGTH },
  },
  { _id: false },
);

/** GeoJSON point inside India, `[lng, lat]`. */
export const pointSchema = new mongoose.Schema(
  {
    type: { type: String, enum: ['Point'], required: true },
    coordinates: {
      type: [Number],
      required: true,
      validate: {
        validator: ([lng, lat, ...rest] = []) =>
          rest.length === 0 &&
          lng >= INDIA_BOUNDS.minLng &&
          lng <= INDIA_BOUNDS.maxLng &&
          lat >= INDIA_BOUNDS.minLat &&
          lat <= INDIA_BOUNDS.maxLat,
        message: VALIDATION_CODES.LOCATION_INVALID,
      },
    },
  },
  { _id: false },
);

/** @param {{ lat: number, lng: number }} location */
export const toPoint = ({ lat, lng }) => ({ type: 'Point', coordinates: [lng, lat] });

/** @param {{ coordinates: number[] } | undefined | null} point */
export const fromPoint = (point) =>
  point?.coordinates ? { lat: point.coordinates[1], lng: point.coordinates[0] } : null;

/**
 * Client view of a verification record: documents without their storage keys.
 * @param {any} verification
 */
export function verificationToJSON(verification) {
  return {
    status: verification?.status ?? VERIFICATION_STATUS.UNSUBMITTED,
    submittedAt: verification?.submittedAt ?? null,
    reviewedAt: verification?.reviewedAt ?? null,
    rejectionReason: verification?.rejectionReason ?? null,
    documents: (verification?.documents ?? []).map((doc) => ({
      id: String(doc._id),
      kind: doc.kind,
      fileName: doc.fileName,
      mimeType: doc.mimeType,
      size: doc.size,
      uploadedAt: doc.uploadedAt,
    })),
  };
}
