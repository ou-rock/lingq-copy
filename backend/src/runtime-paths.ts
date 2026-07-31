import path from 'path';

/**
 * Returns the writable application-data directory.
 *
 * The web/server workflow keeps its historical `./data` default. Electron
 * supplies LINGQ_DATA_DIR so a packaged app never writes into its read-only
 * installation or ASAR directory.
 */
export function getDataDirectory(): string {
  const configured = process.env.LINGQ_DATA_DIR?.trim();
  return configured ? path.resolve(configured) : path.resolve(process.cwd(), 'data');
}
