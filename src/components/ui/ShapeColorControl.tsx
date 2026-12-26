import { useEffect, useState } from 'react';
import { SHAPE_COLOR_SWATCHES } from '../../types/shape';
import { normalizeHexColor } from '../../utils/noteColors';

interface ShapeColorControlProps {
  label: string;
  value: string | null;
  fallbackPickerHex: string;
  allowTransparent?: boolean;
  transparentLabel?: string;
  disabled?: boolean;
  unsupportedNote?: string;
  onChange: (nextColor: string | null) => void;
}

/**
 * Reusable aged-manila-paper color control with live preview, BeBoard preset swatches,
 * transparent toggle, visual native color picker, and validated HEX input.
 */
export function ShapeColorControl({
  label,
  value,
  fallbackPickerHex,
  allowTransparent = true,
  transparentLabel = 'Transparent',
  disabled = false,
  unsupportedNote,
  onChange,
}: ShapeColorControlProps) {
  const [hexDraft, setHexDraft] = useState<string>(value ?? '');
  const [hexError, setHexError] = useState<string | null>(null);

  useEffect(() => {
    setHexDraft(value ?? '');
    setHexError(null);
  }, [value]);

  if (unsupportedNote) {
    return (
      <div className="flex min-w-0 items-center justify-between gap-2 rounded-[2px] border border-[#7E6544]/40 bg-[#EADBB8]/50 px-2.5 py-1.5 text-[11px]">
        <span className="font-bold text-[#2B2118]">{label}</span>
        <span className="truncate font-semibold text-[#574433]">{unsupportedNote}</span>
      </div>
    );
  }

  const handleHexInputChange = (raw: string) => {
    setHexDraft(raw);
    if (hexError) setHexError(null);
    const cleaned = raw.trim().replace(/^#/, '');
    // Live-apply 6-digit hex immediately as the user types without disrupting 3-digit typing
    if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
      const normalized = normalizeHexColor(cleaned);
      if (normalized && normalized !== value) {
        onChange(normalized);
      }
    }
  };

  const commitHexDraft = () => {
    const trimmed = hexDraft.trim();
    if (!trimmed) {
      if (allowTransparent) {
        setHexError(null);
        if (value !== null) onChange(null);
      } else {
        setHexDraft(value ?? fallbackPickerHex);
        setHexError('HEX required (#RRGGBB)');
      }
      return;
    }

    const normalized = normalizeHexColor(trimmed);
    if (!normalized) {
      setHexError('Invalid HEX (#RGB or #RRGGBB)');
      return;
    }

    setHexError(null);
    setHexDraft(normalized);
    if (normalized !== value) {
      onChange(normalized);
    }
  };

  return (
    <div className={disabled ? 'min-w-0 opacity-50 pointer-events-none' : 'min-w-0'}>
      {/* Header + Current Color Preview */}
      <div className="mb-1.5 flex items-center justify-between gap-2 font-bold">
        <span>{label}</span>
        <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] font-bold text-[#574433]">
          <span
            aria-hidden="true"
            style={
              value
                ? { backgroundColor: value }
                : {
                    backgroundImage:
                      'linear-gradient(135deg, #EADBB8 45%, #8E2F25 46%, #8E2F25 54%, #EADBB8 55%)',
                  }
            }
            className="inline-block h-3.5 w-3.5 rounded-[2px] border border-[#2B2118]"
          />
          <span>{value ?? transparentLabel}</span>
        </span>
      </div>

      {/* Swatches row */}
      <div className="flex flex-wrap items-center gap-1.5">
        {allowTransparent && (
          <button
            type="button"
            onClick={() => onChange(null)}
            title={`${transparentLabel} (${label})`}
            aria-label={`${transparentLabel} ${label}`}
            aria-pressed={value === null}
            className={[
              'h-[22px] w-[22px] shrink-0 rounded-full border border-[#2B2118] bg-[#EADBB8] text-[10px] font-bold leading-none text-[#2B2118] transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-[#2B2118] focus-visible:outline-offset-2',
              value === null ? 'ring-2 ring-[#2B2118] ring-offset-1 ring-offset-[#D8C49A]' : '',
            ].join(' ')}
          >
            /
          </button>
        )}

        {SHAPE_COLOR_SWATCHES.map((hex) => (
          <button
            key={`${label}-${hex}`}
            type="button"
            onClick={() => onChange(hex)}
            style={{ backgroundColor: hex }}
            aria-label={`${label} ${hex}`}
            aria-pressed={value === hex}
            title={`${label} ${hex}`}
            className={[
              'h-[22px] w-[22px] shrink-0 rounded-full border border-[#2B2118]/75 transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-[#2B2118] focus-visible:outline-offset-2',
              value === hex ? 'ring-2 ring-[#2B2118] ring-offset-1 ring-offset-[#D8C49A]' : '',
            ].join(' ')}
          />
        ))}
      </div>

      {/* Visual Color Picker + Validated HEX Input */}
      <div className="mt-2 flex min-w-0 items-center gap-1.5">
        <input
          type="color"
          aria-label={`Visual picker for ${label}`}
          value={value ?? fallbackPickerHex}
          onChange={(e) => {
            const normalized = normalizeHexColor(e.target.value);
            if (normalized && normalized !== value) {
              setHexError(null);
              onChange(normalized);
            }
          }}
          className="h-8 w-8 shrink-0 cursor-pointer rounded-[2px] border border-[#2B2118] bg-[#EADBB8] p-0.5 focus-visible:outline-2 focus-visible:outline-[#2B2118] focus-visible:outline-offset-1"
        />
        <input
          type="text"
          value={hexDraft}
          aria-label={`HEX input for ${label}`}
          placeholder={allowTransparent ? 'None or #RRGGBB' : '#RRGGBB'}
          maxLength={8}
          onChange={(e) => handleHexInputChange(e.target.value)}
          onBlur={commitHexDraft}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitHexDraft();
              e.currentTarget.blur();
            } else if (e.key === 'Escape') {
              e.stopPropagation();
              setHexDraft(value ?? '');
              setHexError(null);
              e.currentTarget.blur();
            }
          }}
          className="h-8 min-w-0 flex-1 rounded-[2px] border border-[#2B2118]/70 bg-[#EFE3C7] px-2 py-1 font-hud-data text-xs font-bold uppercase text-[#2B2118] focus:border-[#2B2118] focus:outline-none"
        />
        {allowTransparent && value !== null && (
          <button
            type="button"
            onClick={() => onChange(null)}
            className="hud-key h-8 shrink-0 rounded-[2px] px-2 text-[11px] font-bold"
            title={`Clear ${label}`}
          >
            None
          </button>
        )}
      </div>

      {hexError && (
        <p role="alert" className="mt-1 text-[11px] font-bold text-[#8E2F25]">
          {hexError}
        </p>
      )}
    </div>
  );
}
