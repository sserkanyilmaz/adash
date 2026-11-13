import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  UPLOAD_EXT,
  UPLOAD_HASH_HEX_LENGTH,
  UPLOAD_MIME_TYPES,
  UPLOAD_NAME_PATTERN,
  UPLOADS_URL_PREFIX,
  type UploadMimeType,
  type UploadResponse,
} from '../shared/types';

const MIME_BY_EXT: Record<string, UploadMimeType> = Object.fromEntries(
  UPLOAD_MIME_TYPES.map((t) => [UPLOAD_EXT[t], t]),
) as Record<string, UploadMimeType>;

const ascii = (b: Uint8Array, start: number, end: number) => String.fromCharCode(...b.subarray(start, end));

/**
 * Image type from the file's magic bytes, or null. Only png/jpeg/gif/webp/avif;
 * svg, html and everything else -> null.
 */
export function sniffImageType(b: Uint8Array): UploadMimeType | null {
  if (b.length >= 8 && b[0] === 0x89 && ascii(b, 1, 4) === 'PNG' && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) {
    return 'image/png';
  }
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 6 && (ascii(b, 0, 6) === 'GIF87a' || ascii(b, 0, 6) === 'GIF89a')) return 'image/gif';
  if (b.length >= 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP') return 'image/webp';
  // ISO-BMFF: [size:4]["ftyp"][major brand:4][minor:4][compatible brands...]
  if (b.length >= 12 && ascii(b, 4, 8) === 'ftyp') {
    const boxSize = (b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3];
    const end = Math.min(b.length, boxSize >= 16 ? boxSize : 12);
    const brands = [ascii(b, 8, 12)];
    for (let i = 16; i + 4 <= end; i += 4) brands.push(ascii(b, i, i + 4));
    if (brands.includes('avif') || brands.includes('avis')) return 'image/avif';
  }
  return null;
}

/** Stores content-addressed: <sha256 prefix>.<ext>. Same bytes -> same name (written once). */
export function storeUpload(dir: string, bytes: Uint8Array, type: UploadMimeType): UploadResponse {
  const hash = createHash('sha256').update(bytes).digest('hex').slice(0, UPLOAD_HASH_HEX_LENGTH);
  const name = `${hash}.${UPLOAD_EXT[type]}`;
  mkdirSync(dir, { recursive: true });
  const file = join(dir, name);
  if (!existsSync(file)) {
    const tmp = join(dir, `.${name}.${randomBytes(6).toString('hex')}.tmp`);
    writeFileSync(tmp, bytes, { flag: 'wx' });
    renameSync(tmp, file);
  }
  return { url: UPLOADS_URL_PREFIX + name, bytes: bytes.length, type };
}

/** Reads a stored upload by name; null for an invalid name or a missing file. */
export function readUpload(dir: string, name: string): { bytes: Buffer; type: UploadMimeType } | null {
  if (!UPLOAD_NAME_PATTERN.test(name)) return null;
  const file = join(dir, name);
  try {
    if (!statSync(file).isFile()) return null;
    return { bytes: readFileSync(file), type: MIME_BY_EXT[name.slice(name.lastIndexOf('.') + 1)] };
  } catch {
    return null;
  }
}
