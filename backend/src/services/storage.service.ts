import crypto from 'node:crypto';
import path from 'node:path';
import { env } from '../config/env.js';
import { Errors } from '../lib/errors.js';

export const ALLOWED_IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
export const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024;
export const MAX_IMAGES_PER_REPORT = 3;

export interface SignedUploadResult {
  uploadUrl: string;
  storagePath: string;
  token: string;
  publicUrl: string | null;
}

export function sanitizeExtension(fileName: string, mimeType: string): string {
  const ext = path.extname(fileName).toLowerCase();
  if (mimeType === 'image/jpeg' && (ext === '.jpg' || ext === '.jpeg')) return ext;
  if (mimeType === 'image/png' && ext === '.png') return '.png';
  if (mimeType === 'image/webp' && ext === '.webp') return '.webp';
  if (mimeType === 'image/jpeg') return '.jpg';
  if (mimeType === 'image/png') return '.png';
  return '.webp';
}

export async function createSignedReportImageUpload(
  reportId: string,
  fileName: string,
  mimeType: string,
  sizeBytes: number
): Promise<SignedUploadResult> {
  if (!ALLOWED_IMAGE_MIME_TYPES.has(mimeType)) {
    throw Errors.badRequest('Unsupported image MIME type');
  }
  if (sizeBytes <= 0 || sizeBytes > MAX_IMAGE_SIZE_BYTES) {
    throw Errors.badRequest('Image size must be between 1 byte and 5 MB');
  }

  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw Errors.serviceUnavailable(
      'Image storage is not configured on the server (missing Supabase credentials)'
    );
  }

  const ext = sanitizeExtension(fileName, mimeType);
  const storagePath = `reports/${reportId}/${crypto.randomUUID()}${ext}`;
  const baseUrl = env.SUPABASE_URL.replace(/\/$/, '');
  const signEndpoint = `${baseUrl}/storage/v1/object/upload/sign/${env.SUPABASE_STORAGE_BUCKET}/${storagePath}`;

  const response = await fetch(signEndpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({}),
  });

  if (!response.ok) {
    throw Errors.serviceUnavailable('Failed to generate signed upload URL from Supabase Storage');
  }

  const payload = (await response.json()) as { url?: string; token?: string };
  if (!payload.url || !payload.token) {
    throw Errors.serviceUnavailable('Invalid response from Supabase Storage');
  }

  const uploadUrl = payload.url.startsWith('http') ? payload.url : `${baseUrl}/storage/v1${payload.url}`;
  const publicUrl = `${baseUrl}/storage/v1/object/public/${env.SUPABASE_STORAGE_BUCKET}/${storagePath}`;

  return {
    uploadUrl,
    storagePath,
    token: payload.token,
    publicUrl,
  };
}

export async function deleteStoredImage(storagePath: string): Promise<void> {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    return;
  }
  const baseUrl = env.SUPABASE_URL.replace(/\/$/, '');
  const deleteEndpoint = `${baseUrl}/storage/v1/object/${env.SUPABASE_STORAGE_BUCKET}/${storagePath}`;

  try {
    await fetch(deleteEndpoint, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
        apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      },
    });
  } catch {
    // Best-effort cleanup of remote object
  }
}
