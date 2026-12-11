import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

export interface NativeSaveResult {
  uri: string;
  displayPath: string;
}

export function isNativePlatform(): boolean {
  return Capacitor.isNativePlatform();
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      if (comma < 0) {
        reject(new Error('Failed to encode exported photo to base64'));
        return;
      }
      resolve(result.slice(comma + 1));
    };
    reader.onerror = () =>
      reject(reader.error ?? new Error('FileReader error encoding export'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Saves an exported photo directly to native Android/iOS storage:
 *   Android: Internal Storage / Documents / LumaRoom / <filename>
 *   iOS:     Files App -> On My iPhone -> LumaRoom / <filename>
 * Falls back cleanly to app cache if Documents is restricted by the OS.
 */
export async function saveBlobToNativeDevice(
  blob: Blob,
  filename: string
): Promise<NativeSaveResult> {
  try {
    const perm = await Filesystem.checkPermissions();
    if (perm.publicStorage !== 'granted') {
      await Filesystem.requestPermissions().catch(() => undefined);
    }
  } catch {
    // Android 13+ Scoped Storage does not require legacy storage permission for Documents
  }

  const base64Data = await blobToBase64(blob);
  const relPath = `LumaRoom/${filename}`;

  try {
    const written = await Filesystem.writeFile({
      path: relPath,
      data: base64Data,
      directory: Directory.Documents,
      recursive: true,
    });
    return {
      uri: written.uri,
      displayPath: `Internal Storage / Documents / LumaRoom / ${filename}`,
    };
  } catch {
    // Fallback to app external/cache storage if OEM ROM blocks Documents
    const fallback = await Filesystem.writeFile({
      path: relPath,
      data: base64Data,
      directory: Directory.Cache,
      recursive: true,
    });
    return {
      uri: fallback.uri,
      displayPath: `App Cache / LumaRoom / ${filename} (use Share to save to Gallery)`,
    };
  }
}

/**
 * Opens the native Android/iOS Share Sheet (Google Photos, Gallery, Instagram, WhatsApp, Drive)
 * with the exported photo file attached.
 */
export async function shareBlobOnNativeDevice(
  blob: Blob,
  filename: string,
  existingUri?: string
): Promise<boolean> {
  try {
    let fileUri = existingUri;
    if (!fileUri) {
      const base64Data = await blobToBase64(blob);
      const cached = await Filesystem.writeFile({
        path: `share/${filename}`,
        data: base64Data,
        directory: Directory.Cache,
        recursive: true,
      });
      fileUri = cached.uri;
    }

    await Share.share({
      title: filename,
      text: 'Edited with LumaRoom',
      files: [fileUri],
      dialogTitle: 'Save or Share Photo',
    });
    return true;
  } catch (err) {
    // User dismissing the native share sheet is not a failure
    const msg = err instanceof Error ? err.message : '';
    if (/cancel/i.test(msg)) return true;
    return false;
  }
}
