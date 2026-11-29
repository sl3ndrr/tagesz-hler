import { DATA_LIMITS } from './config.mjs';

function normalizeImageSource(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string') return null;
  const src = value.trim();
  if (!src || src.length > DATA_LIMITS.maxImageSourceChars) return null;
  if (src.startsWith('data:')) {
    const match = /^data:image\/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(src);
    if (!match || match[2].length % 4 !== 0) return null;
    try {
      const bytes = Uint8Array.from(atob(match[2]), character => character.charCodeAt(0));
      const image = inspectImageBytes(bytes);
      const declaredMime = /^jpe?g$/i.test(match[1]) ? 'image/jpeg' : `image/${match[1].toLowerCase()}`;
      return image && image.mime === declaredMime ? src : null;
    } catch (_) {
      return null;
    }
  }
  if (src.length > DATA_LIMITS.maxUrlChars) return null;
  return normalizeImageUrl(src);
}

function normalizeImageUrl(src, origin = globalThis.location?.origin) {
  if (typeof src !== 'string' || !/^https?:\/\//i.test(src) || /[\s\\]/.test(src)) return null;
  try {
    const url = new URL(src);
    const allowed = url.protocol === 'https:' || (url.protocol === 'http:' && url.origin === origin);
    if (!allowed || !url.hostname || url.username || url.password || (url.protocol === 'https:' && !url.hostname.includes('.'))) return null;
    return url.href;
  } catch (_) {
    return null;
  }
}

const MAX_IMAGE_FILE_BYTES = 20 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 24_000_000;
const MAX_IMAGE_DIMENSION = 10_000;

function inspectImageBytes(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 16) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = offset => view.getUint16(offset, false);
  const u32 = offset => view.getUint32(offset, false);
  const ascii = (offset, length) => String.fromCharCode(...bytes.subarray(offset, offset + length));
  let mime = null;
  let width = 0;
  let height = 0;

  if (bytes.length >= 33 && ascii(1, 3) === 'PNG' && bytes[0] === 137 &&
      bytes[4] === 13 && bytes[5] === 10 && bytes[6] === 26 && bytes[7] === 10 &&
      u32(8) === 13 && ascii(12, 4) === 'IHDR') {
    mime = 'image/png';
    width = u32(16);
    height = u32(20);
    if (![1, 2, 4, 8, 16].includes(bytes[24]) || ![0, 2, 3, 4, 6].includes(bytes[25])) return null;
    let offset = 8;
    let hasData = false;
    let ended = false;
    while (offset + 12 <= bytes.length) {
      const length = u32(offset);
      if (length > bytes.length - offset - 12) return null;
      const type = ascii(offset + 4, 4);
      if (type === 'IDAT') hasData = true;
      if (type === 'IEND') {
        ended = length === 0 && offset + 12 === bytes.length;
        break;
      }
      offset += length + 12;
    }
    if (!hasData || !ended) return null;
  } else if (ascii(0, 3) === 'GIF' && ['87a', '89a'].includes(ascii(3, 3))) {
    mime = 'image/gif';
    width = view.getUint16(6, true);
    height = view.getUint16(8, true);
    if (bytes.at(-1) !== 0x3b || !bytes.includes(0x2c, 13)) return null;
  } else if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    mime = 'image/jpeg';
    if (bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9) return null;
    let offset = 2;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset] !== 0xff) return null;
      while (bytes[offset] === 0xff) offset++;
      const marker = bytes[offset++];
      if (marker === 0xda) break;
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 2 > bytes.length) return null;
      const length = u16(offset);
      if (length < 2 || offset + length > bytes.length) return null;
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
        if (length < 7) return null;
        height = u16(offset + 3);
        width = u16(offset + 5);
      }
      offset += length;
    }
  } else if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP' && view.getUint32(4, true) + 8 === bytes.length) {
    mime = 'image/webp';
    const chunk = ascii(12, 4);
    if (chunk === 'VP8X' && bytes.length >= 30) {
      width = 1 + bytes[24] + (bytes[25] << 8) + (bytes[26] << 16);
      height = 1 + bytes[27] + (bytes[28] << 8) + (bytes[29] << 16);
    } else if (chunk === 'VP8L' && bytes.length >= 25 && bytes[20] === 0x2f) {
      width = 1 + (((bytes[22] & 0x3f) << 8) | bytes[21]);
      height = 1 + (((bytes[24] & 0x0f) << 10) | (bytes[23] << 2) | (bytes[22] >> 6));
    } else if (chunk === 'VP8 ' && bytes.length >= 30 && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      width = view.getUint16(26, true) & 0x3fff;
      height = view.getUint16(28, true) & 0x3fff;
    }
  }
  if (!mime || !width || !height || width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION ||
      width * height > MAX_IMAGE_PIXELS) return null;
  return { mime, width, height };
}

export { normalizeImageSource, normalizeImageUrl, inspectImageBytes, MAX_IMAGE_FILE_BYTES };
