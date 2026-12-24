/** The most one drop from a browser may bring, all its files together. */
export const MAX_IMPORT_BYTES = 2 * 1024 ** 3;
/** Files and folders in one drop from a browser. */
export const MAX_IMPORT_ENTRIES = 10_000;
/** A file travels in parts of this size, so a proxy that limits a request's body lets large files through. */
export const UPLOAD_PART_BYTES = 8 * 1024 ** 2;
