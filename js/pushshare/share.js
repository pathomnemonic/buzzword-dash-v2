/**
 * share.js — the push and share foundation's share helper, ported from
 * @pathomnemonic/push-share-client (client/src/share.ts) to this app's plain JS,
 * and adapted to this repo's one rule: raw browser share and clipboard APIs live
 * in js/platform.js and nowhere else (tests/unit/platformaudit.test.js). So this
 * module keeps the foundation's shape and channel names, and does the actual
 * sharing through platform.js, which has the same fallback order (native sheet,
 * then Web Share, then clipboard) plus the app's analytics.
 *
 * Channels: 'native' (a share sheet opened, or a file saved and offered),
 * 'clipboard' (the text was copied instead), 'failed' (neither worked; the
 * caller decides how to tell the player).
 */

import { shareText as platformShareText, saveFile, copyText } from '../platform.js';

/**
 * Share text (and optionally a URL). Never rejects.
 * @param {{ title?: string, text: string, url?: string }} opts
 * @returns {Promise<'native'|'clipboard'|'failed'>}
 */
export async function shareText(opts) {
  try {
    const result = await platformShareText({ title: opts.title || '', text: opts.text, url: opts.url || '', kind: 'other' });
    if (result === 'shared') return 'native';
    if (result === 'copied') return 'clipboard';
    return 'failed';
  } catch (e) {
    return 'failed';
  }
}

/**
 * Share a file by URI. platform.js shares files from a Blob (saveFile), not from
 * a URI, so a bare URI has no path here; callers with a Blob use shareBlobFile.
 * @param {{ title?: string, text?: string, url?: string, fileUri: string }} opts
 * @returns {Promise<'native'|'clipboard'|'failed'>}
 */
export async function shareFile(opts) {
  void opts;
  return 'failed';
}

/**
 * Share an in-memory file (a rendered card PNG, say). On the phone it is written
 * to the cache and offered through the share sheet; in a browser it downloads.
 * @param {Blob} blob
 * @param {string} filename
 * @param {{ title?: string, text?: string }} [opts]
 * @returns {Promise<'native'|'clipboard'|'failed'>}
 */
export async function shareBlobFile(blob, filename, opts) {
  void opts;
  try {
    const result = await saveFile(blob, filename);
    return result === 'failed' ? 'failed' : 'native';
  } catch (e) {
    return 'failed';
  }
}

/**
 * Copy text to the clipboard.
 * @param {string} text
 * @returns {Promise<'native'|'clipboard'|'failed'>}
 */
export async function copyToClipboard(text) {
  try {
    return (await copyText(text)) ? 'clipboard' : 'failed';
  } catch (e) {
    return 'failed';
  }
}
