import React from 'react';
import * as Slider from '@radix-ui/react-slider';

interface EditSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  defaultValue?: number;
  trackGradient?: string;
  formatValue?: (val: number) => string;
  onChange: (val: number) => void;
  onDragStart?: () => void;
  onCommit?: (val: number) => void;
}

function defaultFormat(val: number, step: number): string {
  const decimals = step < 1 ? 2 : 0;
  const fixed = val.toFixed(decimals);
  return val > 0 ? `+${fixed}` : fixed;
}

export const EditSlider: React.FC<EditSliderProps> = ({
  label,
  value,
  min,
  max,
  step = 1,
  defaultValue = 0,
  trackGradient,
  formatValue,
  onChange,
  onDragStart,
  onCommit,
}) => {
  const formatted = formatValue
    ? formatValue(value)
    : defaultFormat(value, step);
  const isModified = Math.abs(value - defaultValue) > 1e-5;

  const handleReset = () => {
    onChange(defaultValue);
    onCommit?.(defaultValue);
  };

  // Compute bipolar center indicator position when min < 0 < max
  const isBipolar = min < 0 && max > 0;
  const zeroPercent = isBipolar ? ((0 - min) / (max - min)) * 100 : 0;
  const valPercent = ((value - min) / (max - min)) * 100;
  const rangeLeft = isBipolar ? Math.min(zeroPercent, valPercent) : 0;
  const rangeWidth = isBipolar ? Math.abs(valPercent - zeroPercent) : valPercent;

  return (
    <div className="space-y-1 select-none">
      <div className="flex items-center justify-between text-xs">
        <button
          type="button"
          onDoubleClick={handleReset}
          title={`Double-click to reset ${label}`}
          className={`text-left transition-colors ${
            isModified ? 'text-white font-medium' : 'text-lr-text/85'
          } hover:text-white`}
        >
          {label}
        </button>
        <button
          type="button"
          onDoubleClick={handleReset}
          title={`Double-click to reset ${label}`}
          className={`font-mono text-[11px] tabular-nums ${
            isModified ? 'text-lr-accent' : 'text-lr-muted'
          }`}
        >
          {formatted}
        </button>
      </div>

      <Slider.Root
        className="relative flex items-center select-none touch-none w-full h-7 md:h-5 cursor-pointer"
        value={[value]}
        min={min}
        max={max}
        step={step}
        aria-label={label}
        onPointerDown={() => onDragStart?.()}
        onDoubleClick={handleReset}
        onValueChange={([next]) => onChange(next)}
        onValueCommit={([next]) => onCommit?.(next)}
      >
        <Slider.Track
          className="relative grow rounded-full h-1.5 overflow-hidden border border-lr-border/80"
          style={{
            background: trackGradient ?? '#161616',
          }}
        >
          {!trackGradient && (
            <div
              className="absolute h-full bg-lr-accent/85 rounded-full"
              style={{
                left: `${rangeLeft}%`,
                width: `${rangeWidth}%`,
              }}
            />
          )}
          {isBipolar && (
            <div
              className="absolute top-0 bottom-0 w-px bg-white/40 pointer-events-none"
              style={{ left: `${zeroPercent}%` }}
            />
          )}
        </Slider.Track>
        <Slider.Thumb
          aria-label={label}
          className="block w-5 h-5 md:w-3.5 md:h-3.5 bg-lr-text hover:bg-white border border-black/60 rounded-full shadow focus:outline-none focus:ring-2 focus:ring-lr-accent"
        />
      </Slider.Root>
    </div>
  );
};
