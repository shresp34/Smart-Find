
import crypto from 'node:crypto';
import { v2 as cloudinary } from 'cloudinary';
import { env } from '../config/env.js';
import { Errors } from '../lib/errors.js';

export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

export const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024;
export const MAX_IMAGES_PER_REPORT = 3;

export interface SignedUploadResult {
  uploadUrl: string;
  storagePath: string;
  signature: string;
  timestamp: number;
  apiKey: string;
  cloudName: string;
  publicUrl: null;
}

function getCloudinaryConfig() {
  const { CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET } = env;

  if (!CLOUDINARY_CLOUD_NAME || !CLOUDINARY_API_KEY || !CLOUDINARY_API_SECRET) {
    throw Errors.serviceUnavailable(
      'Image storage is not configured on the server'
    );
  }

  cloudinary.config({
    cloud_name: CLOUDINARY_CLOUD_NAME,
    api_key: CLOUDINARY_API_KEY,
    api_secret: CLOUDINARY_API_SECRET,
    secure: true,
  });

  return {
    cloudName: CLOUDINARY_CLOUD_NAME,
    apiKey: CLOUDINARY_API_KEY,
    apiSecret: CLOUDINARY_API_SECRET,
  };
}

export function sanitizeExtension(fileName: string, mimeType: string): string {
  if (mimeType === 'image/jpeg') return '.jpg';
  if (mimeType === 'image/png') return '.png';
  if (mimeType === 'image/webp') return '.webp';
  return '';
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

  const { cloudName, apiKey, apiSecret } = getCloudinaryConfig();

  const timestamp = Math.floor(Date.now() / 1000);
  const storagePath = `reports/${reportId}/${crypto.randomUUID()}`;

  const paramsToSign = {
    public_id: storagePath,
    timestamp,
    type: 'authenticated',
  };

  const signature = cloudinary.utils.api_sign_request(
    paramsToSign,
    apiSecret
  );

  return {
    uploadUrl: `https://api.cloudinary.com/v1_1/${cloudName}/image/upload`,
    storagePath,
    signature,
    timestamp,
    apiKey,
    cloudName,
    publicUrl: null,
  };
}

export async function deleteStoredImage(storagePath: string): Promise<void> {
  try {
    getCloudinaryConfig();

    await cloudinary.uploader.destroy(storagePath, {
      resource_type: 'image',
      type: 'authenticated',
      invalidate: true,
    });
  } catch {
    // Best-effort cleanup of remote object.
  }
}

export async function verifyStoredReportImage(
  storagePath: string,
  reportId: string,
  mimeType: string,
  sizeBytes: number
): Promise<void> {
  const expectedPrefix = `reports/${reportId}/`;

  if (!storagePath.startsWith(expectedPrefix)) {
    throw Errors.badRequest('Invalid storagePath for this report');
  }

  const { cloudName } = getCloudinaryConfig();
  void cloudName;

  let resource;

  try {
    resource = await cloudinary.api.resource(storagePath, {
      resource_type: 'image',
      type: 'authenticated',
    });
  } catch {
    throw Errors.badRequest('Uploaded image was not found in Cloudinary');
  }

  const formatToMimeType: Record<string, string> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
  };

  const actualMimeType = formatToMimeType[resource.format];

  if (
    resource.public_id !== storagePath ||
    resource.type !== 'authenticated' ||
    !actualMimeType ||
    actualMimeType !== mimeType ||
    resource.bytes !== sizeBytes ||
    resource.bytes <= 0 ||
    resource.bytes > MAX_IMAGE_SIZE_BYTES
  ) {
    throw Errors.badRequest('Uploaded image failed verification');
  }
}

export async function getStoredReportImageContent(
  storagePath: string,
  reportId: string
): Promise<{ buffer: Buffer; mimeType: string }> {
  if (!storagePath.startsWith(`reports/${reportId}/`)) {
    throw Errors.notFound('Image not found');
  }

  getCloudinaryConfig();

  let resource;

  try {
    resource = await cloudinary.api.resource(storagePath, {
      resource_type: 'image',
      type: 'authenticated',
    });
  } catch {
    throw Errors.notFound('Image not found');
  }

  const mimeTypes: Record<string, string> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
  };

  const mimeType = mimeTypes[resource.format];

  if (
    resource.type !== 'authenticated' ||
    !mimeType ||
    resource.bytes <= 0 ||
    resource.bytes > MAX_IMAGE_SIZE_BYTES
  ) {
    throw Errors.notFound('Image not found');
  }

  const signedUrl = cloudinary.url(storagePath, {
    resource_type: 'image',
    type: 'authenticated',
    sign_url: true,
    secure: true,
    format: resource.format,
  });

  const response = await fetch(signedUrl);

  if (!response.ok) {
    throw Errors.serviceUnavailable('Unable to retrieve image');
  }

  return {
    buffer: Buffer.from(await response.arrayBuffer()),
    mimeType,
  };
}
