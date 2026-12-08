import React, { useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import type {
  SmartCollectionRule,
  SmartRuleField,
  SmartRuleOperator,
} from '@/types/models';

interface SmartCollectionDialogProps {
  onClose: () => void;
  onCreate: (
    name: string,
    match: 'all' | 'any',
    rules: SmartCollectionRule[]
  ) => void;
}

const FIELD_OPTIONS: Array<{ field: SmartRuleField; label: string }> = [
  { field: 'rating', label: 'Star Rating' },
  { field: 'flag', label: 'Flag Status' },
  { field: 'colorLabel', label: 'Colour Label' },
  { field: 'cameraModel', label: 'Camera' },
  { field: 'lensModel', label: 'Lens' },
  { field: 'iso', label: 'ISO' },
  { field: 'fileExtension', label: 'File Type (ext)' },
  { field: 'keyword', label: 'Keyword' },
  { field: 'hasEdits', label: 'Has Edits' },
];

const OPERATOR_OPTIONS: Array<{ op: SmartRuleOperator; label: string }> = [
  { op: 'eq', label: 'equals' },
  { op: 'neq', label: 'not equals' },
  { op: 'gte', label: '≥' },
  { op: 'lte', label: '≤' },
  { op: 'contains', label: 'contains' },
];

export const SmartCollectionDialog: React.FC<SmartCollectionDialogProps> = ({
  onClose,
  onCreate,
}) => {
  const [name, setName] = useState('');
  const [match, setMatch] = useState<'all' | 'any'>('all');
  const [rules, setRules] = useState<SmartCollectionRule[]>([
    { field: 'rating', operator: 'gte', value: 4 },
  ]);

  const updateRule = (idx: number, patch: Partial<SmartCollectionRule>) => {
    setRules((prev) =>
      prev.map((r, i) => (i === idx ? { ...r, ...patch } : r))
    );
  };

  const addRule = () => {
    setRules((prev) => [
      ...prev,
      { field: 'cameraModel', operator: 'contains', value: '' },
    ]);
  };

  const removeRule = (idx: number) => {
    setRules((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || rules.length === 0) return;
    onCreate(name.trim(), match, rules);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Create Smart Collection"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-lg rounded-md bg-lr-panel border border-lr-border shadow-2xl overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-lr-border flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">
            New Smart Collection
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-lr-muted hover:text-white"
            aria-label="Close dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="sc-name"
                className="block text-[11px] text-lr-muted mb-1"
              >
                Collection Name
              </label>
              <input
                id="sc-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. 4★+ Canon Selects"
                className="w-full bg-lr-canvas border border-lr-border rounded px-2.5 py-1.5 text-xs text-lr-text focus:outline-none focus:border-lr-accent"
              />
            </div>

            <div>
              <label
                htmlFor="sc-match"
                className="block text-[11px] text-lr-muted mb-1"
              >
                Match Mode
              </label>
              <select
                id="sc-match"
                value={match}
                onChange={(e) => setMatch(e.target.value as 'all' | 'any')}
                className="w-full bg-lr-canvas border border-lr-border rounded px-2.5 py-1.5 text-xs text-lr-text focus:outline-none focus:border-lr-accent"
              >
                <option value="all">Match ALL rules (AND)</option>
                <option value="any">Match ANY rule (OR)</option>
              </select>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-lr-muted">
                Rules
              </span>
              <button
                type="button"
                onClick={addRule}
                className="flex items-center gap-1 px-2 py-0.5 rounded bg-lr-surface hover:bg-lr-elevated border border-lr-border text-[11px] text-lr-text"
              >
                <Plus className="w-3 h-3" />
                <span>Add Rule</span>
              </button>
            </div>

            {rules.map((rule, idx) => (
              <div key={idx} className="flex items-center gap-1.5">
                <select
                  value={rule.field}
                  onChange={(e) => {
                    const nextField = e.target.value as SmartRuleField;
                    const defaultVal =
                      nextField === 'rating'
                        ? 4
                        : nextField === 'iso'
                          ? 800
                          : nextField === 'flag'
                            ? 'pick'
                            : nextField === 'colorLabel'
                              ? 'green'
                              : nextField === 'hasEdits'
                                ? true
                                : '';
                    updateRule(idx, { field: nextField, value: defaultVal });
                  }}
                  aria-label="Rule field"
                  className="bg-lr-canvas border border-lr-border rounded px-2 py-1 text-xs text-lr-text"
                >
                  {FIELD_OPTIONS.map((f) => (
                    <option key={f.field} value={f.field}>
                      {f.label}
                    </option>
                  ))}
                </select>

                <select
                  value={rule.operator}
                  onChange={(e) =>
                    updateRule(idx, {
                      operator: e.target.value as SmartRuleOperator,
                    })
                  }
                  aria-label="Rule operator"
                  className="bg-lr-canvas border border-lr-border rounded px-2 py-1 text-xs text-lr-text"
                >
                  {OPERATOR_OPTIONS.map((o) => (
                    <option key={o.op} value={o.op}>
                      {o.label}
                    </option>
                  ))}
                </select>

                {rule.field === 'hasEdits' ? (
                  <select
                    value={String(rule.value)}
                    onChange={(e) =>
                      updateRule(idx, { value: e.target.value === 'true' })
                    }
                    className="flex-1 bg-lr-canvas border border-lr-border rounded px-2 py-1 text-xs text-lr-text"
                  >
                    <option value="true">True</option>
                    <option value="false">False</option>
                  </select>
                ) : rule.field === 'flag' ? (
                  <select
                    value={String(rule.value)}
                    onChange={(e) => updateRule(idx, { value: e.target.value })}
                    className="flex-1 bg-lr-canvas border border-lr-border rounded px-2 py-1 text-xs text-lr-text"
                  >
                    <option value="pick">Pick</option>
                    <option value="reject">Reject</option>
                    <option value="none">Unflagged</option>
                  </select>
                ) : (
                  <input
                    type={
                      rule.field === 'rating' || rule.field === 'iso'
                        ? 'number'
                        : 'text'
                    }
                    value={String(rule.value)}
                    onChange={(e) =>
                      updateRule(idx, {
                        value:
                          rule.field === 'rating' || rule.field === 'iso'
                            ? Number(e.target.value)
                            : e.target.value,
                      })
                    }
                    placeholder="Value..."
                    className="flex-1 min-w-0 bg-lr-canvas border border-lr-border rounded px-2 py-1 text-xs text-lr-text"
                  />
                )}

                {rules.length > 1 && (
                  <button
                    type="button"
                    onClick={() => removeRule(idx)}
                    className="p-1 text-lr-muted hover:text-rose-400"
                    aria-label="Remove rule"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="px-4 py-3 border-t border-lr-border flex justify-end gap-2 bg-lr-canvas/50">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded bg-lr-surface hover:bg-lr-elevated border border-lr-border text-xs text-lr-text"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!name.trim()}
            className="px-3 py-1.5 rounded bg-lr-accent hover:bg-lr-accentHover disabled:opacity-40 text-xs font-medium text-white"
          >
            Create Smart Collection
          </button>
        </div>
      </form>
    </div>
  );
};
