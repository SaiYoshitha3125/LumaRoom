import type {
  Photo,
  SmartCollection,
  SmartCollectionRule,
} from '@/types/models';

export const DEFAULT_SMART_COLLECTIONS: SmartCollection[] = [
  {
    id: 'smart-five-stars',
    name: 'Five Stars (5★)',
    match: 'all',
    rules: [{ field: 'rating', operator: 'gte', value: 5 }],
    createdAt: 1,
  },
  {
    id: 'smart-edited',
    name: 'Edited Photographs',
    match: 'all',
    rules: [{ field: 'hasEdits', operator: 'eq', value: true }],
    createdAt: 2,
  },
  {
    id: 'smart-high-iso',
    name: 'High ISO (≥ 1600)',
    match: 'all',
    rules: [{ field: 'iso', operator: 'gte', value: 1600 }],
    createdAt: 3,
  },
];

export function evaluateSmartRule(
  photo: Photo,
  rule: SmartCollectionRule
): boolean {
  const op = rule.operator;

  switch (rule.field) {
    case 'rating': {
      const target = Number(rule.value);
      if (op === 'eq') return photo.rating === target;
      if (op === 'neq') return photo.rating !== target;
      if (op === 'gte') return photo.rating >= target;
      if (op === 'lte') return photo.rating <= target;
      return false;
    }

    case 'iso': {
      const iso = photo.exif.iso;
      if (iso === undefined) return false;
      const target = Number(rule.value);
      if (op === 'eq') return iso === target;
      if (op === 'neq') return iso !== target;
      if (op === 'gte') return iso >= target;
      if (op === 'lte') return iso <= target;
      return false;
    }

    case 'flag': {
      const val = String(rule.value);
      return op === 'neq' ? photo.flag !== val : photo.flag === val;
    }

    case 'colorLabel': {
      const val = String(rule.value);
      return op === 'neq' ? photo.colorLabel !== val : photo.colorLabel === val;
    }

    case 'hasEdits': {
      const target = Boolean(rule.value === true || rule.value === 'true');
      return op === 'neq' ? photo.hasEdits !== target : photo.hasEdits === target;
    }

    case 'fileExtension': {
      const ext = photo.fileExtension.toLowerCase();
      const target = String(rule.value).trim().toLowerCase().replace(/^\./, '');
      if (op === 'contains') return ext.includes(target);
      return op === 'neq' ? ext !== target : ext === target;
    }

    case 'cameraModel': {
      const cam = [photo.exif.cameraMake, photo.exif.cameraModel]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      const target = String(rule.value).trim().toLowerCase();
      if (!target) return true;
      if (op === 'contains') return cam.includes(target);
      if (op === 'neq') return !cam.includes(target);
      return cam === target;
    }

    case 'lensModel': {
      const lens = (photo.exif.lensModel ?? '').toLowerCase();
      const target = String(rule.value).trim().toLowerCase();
      if (!target) return true;
      if (op === 'contains') return lens.includes(target);
      if (op === 'neq') return !lens.includes(target);
      return lens === target;
    }

    case 'keyword': {
      const target = String(rule.value).trim().toLowerCase();
      if (!target) return true;
      const matches = photo.keywords.some((k) =>
        op === 'contains'
          ? k.toLowerCase().includes(target)
          : k.toLowerCase() === target
      );
      return op === 'neq' ? !matches : matches;
    }
  }
}

export function evaluateSmartCollection(
  photos: Photo[],
  smartCollection: SmartCollection
): Photo[] {
  if (smartCollection.rules.length === 0) return photos;

  return photos.filter((photo) =>
    smartCollection.match === 'all'
      ? smartCollection.rules.every((r) => evaluateSmartRule(photo, r))
      : smartCollection.rules.some((r) => evaluateSmartRule(photo, r))
  );
}
