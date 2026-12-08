import type { ColorLabel } from '@/types/models';

export function formatShutterSpeed(seconds?: number): string {
  if (!seconds || seconds <= 0) return '—';
  if (seconds >= 1) {
    return `${Math.round(seconds * 10) / 10} s`;
  }
  const denominator = Math.round(1 / seconds);
  return `1/${denominator} s`;
}

export function formatAperture(fNumber?: number): string {
  if (!fNumber || fNumber <= 0) return '—';
  return `f/${fNumber}`;
}

export function formatFocalLength(mm?: number): string {
  if (!mm || mm <= 0) return '—';
  return `${mm} mm`;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatCaptureDate(timestamp?: number): string {
  if (!timestamp) return '—';
  return new Date(timestamp).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatGps(lat?: number, lon?: number): string {
  if (lat === undefined || lon === undefined) return '—';
  const latDir = lat >= 0 ? 'N' : 'S';
  const lonDir = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(5)}° ${latDir}, ${Math.abs(lon).toFixed(5)}° ${lonDir}`;
}

export const COLOR_LABEL_META: Record<
  ColorLabel,
  { label: string; hex: string; keyHint: string }
> = {
  none: { label: 'None', hex: 'transparent', keyHint: '' },
  red: { label: 'Red', hex: '#d94848', keyHint: '6' },
  yellow: { label: 'Yellow', hex: '#d9b448', keyHint: '7' },
  green: { label: 'Green', hex: '#48b86a', keyHint: '8' },
  blue: { label: 'Blue', hex: '#4a90d9', keyHint: '9' },
  purple: { label: 'Purple', hex: '#9b64d9', keyHint: '' },
};
