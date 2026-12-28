/**
 * Where a photo was taken, found in its file so the app's copy can go up
 * without it. Every member of an event can open and save the original, and a
 * photo taken at home would show them where that is.
 *
 * Only the location goes. The picture isn't encoded again, the date, the camera
 * and the rotation stay, and the file keeps its length: the location is cut from
 * the Exif list, or blanked in XMP, inside the space it already takes.
 */

/** Bytes to write over the file's own, from `at`. */
export type PhotoEdit = { at: number; bytes: Uint8Array };

/** Reads `length` bytes from `at`; fewer at the end of the file. */
export type ReadPhoto = (at: number, length: number) => Uint8Array;

/** No photo that goes up is larger (`MAX_PHOTO_SIZE_BYTES`). */
const WHOLE_FILE_BYTES = 25 * 1024 * 1024;
const GPS_TAG = 0x8825;
/** Bytes per value of each TIFF type, by its number. */
const TIFF_TYPE_BYTES = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];
const EXIF_HEADER = "Exif\0\0";
const XMP_HEADER = "http://ns.adobe.com/";

const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

const text = (bytes: Uint8Array) => {
  let out = "";
  for (let at = 0; at < bytes.length; at += 4096) out += String.fromCharCode(...bytes.subarray(at, at + 4096));
  return out;
};

const startsWith = (bytes: Uint8Array, prefix: string) => text(bytes.subarray(0, prefix.length)) === prefix;

/** Takes the location out of an Exif block, in place. False when it has none. */
const cutExifLocation = (tiff: Uint8Array): boolean => {
  const data = view(tiff);
  const little = data.getUint16(0) === 0x4949;
  const list = data.getUint32(4, little);
  const count = data.getUint16(list, little);
  const end = list + 2 + count * 12;
  for (let entry = list + 2; entry < end; entry += 12) {
    if (data.getUint16(entry, little) !== GPS_TAG) continue;

    const gps = data.getUint32(entry + 8, little);
    // The file's own header takes the first 8 bytes: a pointer into it is wrong.
    if (gps >= 8 && gps + 2 <= tiff.length) {
      const gpsEnd = Math.min(gps + 2 + data.getUint16(gps, little) * 12, tiff.length);
      for (let value = gps + 2; value + 12 <= gpsEnd; value += 12) {
        const size = (TIFF_TYPE_BYTES[data.getUint16(value + 2, little)] ?? 0) * data.getUint32(value + 4, little);
        const at = data.getUint32(value + 8, little);
        if (size > 4) tiff.fill(0, at, at + size);
      }
      tiff.fill(0, gps, gpsEnd);
    }
    // What follows the entry, with the link to the next list, moves up over it.
    tiff.copyWithin(entry, entry + 12, end + 4);
    tiff.fill(0, end - 8, end + 4);
    data.setUint16(list, count - 1, little);
    return true;
  }
  return false;
};

/** Blanks every GPS value in an XMP packet, in place. False when it has none. */
const blankXmpLocation = (xmp: Uint8Array): boolean => {
  let found = false;
  for (const match of text(xmp).matchAll(/(gps[a-z]+\s*=\s*["'])([^"'<]+)|(<[\w-]+:gps[a-z]+[^<>]*>)([^<]+)/gi)) {
    const start = match.index + (match[1] ?? match[3])!.length;
    xmp.fill(0x20, start, start + (match[2] ?? match[4])!.length);
    found = true;
  }
  return found;
};

type OnEdit = (at: number, bytes: Uint8Array) => void;

const readJpeg = (read: ReadPhoto, edit: OnEdit) => {
  let at = 2;
  for (;;) {
    const head = read(at, 4);
    const marker = view(head).getUint16(0);
    // The picture starts here: what describes it comes before.
    if (marker === 0xffda || marker >> 8 !== 0xff) return;
    const length = view(head).getUint16(2);
    if (marker === 0xffe1) {
      const body = read(at + 4, length - 2);
      const changed = startsWith(body, EXIF_HEADER)
        ? cutExifLocation(body.subarray(EXIF_HEADER.length))
        : startsWith(body, XMP_HEADER) && blankXmpLocation(body);
      if (changed) edit(at + 4, body);
    }
    at += 2 + length;
  }
};

const CRC_TABLE = Array.from({ length: 256 }, (_, byte) => {
  let value = byte;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  return value;
});

const crc32 = (bytes: Uint8Array) => {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return ~crc >>> 0;
};

const readPng = (read: ReadPhoto, edit: OnEdit) => {
  let at = 8;
  for (;;) {
    const head = read(at, 8);
    if (head.length < 8) return;
    const length = view(head).getUint32(0);
    const type = text(head.subarray(4));
    if (type === "eXIf" || type === "iTXt") {
      const chunk = read(at + 4, length + 8);
      const body = chunk.subarray(4, 4 + length);
      if (type === "eXIf" ? cutExifLocation(body) : blankXmpLocation(body)) {
        // A chunk ends with a checksum of its type and body.
        view(chunk).setUint32(4 + length, crc32(chunk.subarray(0, 4 + length)));
        edit(at + 4, chunk);
      }
    }
    at += 12 + length;
  }
};

const readWebp = (read: ReadPhoto, edit: OnEdit) => {
  let at = 12;
  for (;;) {
    const head = read(at, 8);
    if (head.length < 8) return;
    const length = view(head).getUint32(4, true);
    const type = text(head.subarray(0, 4));
    if (type === "EXIF" || type === "XMP ") {
      const body = read(at + 8, length);
      const tiff = startsWith(body, EXIF_HEADER) ? body.subarray(EXIF_HEADER.length) : body;
      if (type === "EXIF" ? cutExifLocation(tiff) : blankXmpLocation(body)) edit(at + 8, body);
    }
    at += 8 + length + (length % 2);
  }
};

type Box = { type: string; start: number; end: number };

/** The boxes between `start` and `end`; `start` and `end` of each are its contents. */
const boxesIn = (read: ReadPhoto, start: number, end: number): Box[] => {
  const boxes: Box[] = [];
  let at = start;
  while (at < end) {
    const head = read(at, 16);
    if (head.length < 8) break;
    const short = view(head).getUint32(0);
    const size = short === 1 ? Number(view(head).getBigUint64(8)) : short === 0 ? end - at : short;
    if (size < 8) break;
    boxes.push({ type: text(head.subarray(4, 8)), start: at + (short === 1 ? 16 : 8), end: at + size });
    at += size;
  }
  return boxes;
};

/** HEIC and HEIF: a table names the Exif and XMP items, another says where their bytes are. */
const readHeic = (read: ReadPhoto, edit: OnEdit) => {
  const metaBox = boxesIn(read, 0, Infinity).find(({ type }) => type === "meta");
  if (!metaBox) return;
  const meta = read(metaBox.start, metaBox.end - metaBox.start);
  const data = view(meta);
  const readMeta: ReadPhoto = (at, length) => meta.subarray(at, at + length);
  const parts = boxesIn(readMeta, 4, meta.length);
  const names = parts.find(({ type }) => type === "iinf");
  const places = parts.find(({ type }) => type === "iloc");
  const inside = parts.find(({ type }) => type === "idat");
  if (!names || !places) return;

  const kinds = new Map<number, string>();
  for (const { start, end } of boxesIn(readMeta, names.start + (data.getUint8(names.start) === 0 ? 6 : 8), names.end)) {
    const wide = data.getUint8(start) >= 3;
    const kind = start + (wide ? 10 : 8);
    if (kind + 4 <= end) {
      kinds.set(wide ? data.getUint32(start + 4) : data.getUint16(start + 4), text(readMeta(kind, 4)));
    }
  }

  let at = places.start;
  const next = (bytes: number) => {
    let value = 0;
    for (let i = 0; i < bytes; i += 1) value = value * 256 + data.getUint8(at + i);
    at += bytes;
    return value;
  };
  const version = next(1);
  next(3);
  const sizes = next(2);
  const [offsetBytes, lengthBytes, baseBytes] = [sizes >> 12, (sizes >> 8) & 15, (sizes >> 4) & 15] as const;
  const indexBytes = version === 0 ? 0 : sizes & 15;
  const count = next(version < 2 ? 2 : 4);
  for (let item = 0; item < count; item += 1) {
    const kind = kinds.get(next(version < 2 ? 2 : 4));
    const method = version === 0 ? 0 : next(2) & 15;
    next(2);
    const base = next(baseBytes) + (method === 1 && inside ? metaBox.start + inside.start : 0);
    const extents = next(2);
    for (let extent = 0; extent < extents; extent += 1) {
      next(indexBytes);
      const start = base + next(offsetBytes);
      const length = next(lengthBytes);
      if (method > 1 || (kind !== "Exif" && kind !== "mime")) continue;
      const body = read(start, length);
      // An Exif item says first how far into it the block starts.
      const changed =
        kind === "Exif" ? cutExifLocation(body.subarray(4 + view(body).getUint32(0))) : blankXmpLocation(body);
      if (changed) edit(start, body);
    }
  }
};

/**
 * The edits that take the location out of a photo; none when it has none. A
 * file that can't be read as a photo gets what was found up to there, and still
 * goes up.
 */
export const photoLocationEdits = (read: ReadPhoto): PhotoEdit[] => {
  const edits: PhotoEdit[] = [];
  const edit: OnEdit = (at, bytes) => edits.push({ at, bytes });
  try {
    const head = text(read(0, 12));
    if (head.startsWith("\xff\xd8")) readJpeg(read, edit);
    else if (head.startsWith("\x89PNG")) readPng(read, edit);
    else if (head.startsWith("RIFF") && head.endsWith("WEBP")) readWebp(read, edit);
    else if (head.slice(4, 8) === "ftyp") readHeic(read, edit);
    else if (head.startsWith("II*\0") || head.startsWith("MM\0*")) {
      // A raw photo (DNG) is one Exif block from its first byte, and its lists can be anywhere in it.
      const raw = read(0, WHOLE_FILE_BYTES);
      if (cutExifLocation(raw)) edit(0, raw);
    }
  } catch {
    // Cut short or damaged.
  }
  return edits;
};
