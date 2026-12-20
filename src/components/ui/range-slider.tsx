import * as Slider from "@radix-ui/react-slider";
import type { ReactNode } from "react";

type RangeSliderProps = {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  onChange: (value: number) => void;
  accessory?: ReactNode;
};

export function RangeSlider({
  label,
  value,
  min,
  max,
  step,
  display,
  onChange,
  accessory,
}: RangeSliderProps) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm text-fg">{label}</span>
        <span className="flex items-center gap-2 text-sm tabular-nums text-muted">
          {accessory}
          {display}
        </span>
      </div>
      <Slider.Root
        className="relative flex h-11 touch-none items-center select-none"
        value={[value]}
        min={min}
        max={max}
        step={step}
        onValueChange={(next) => {
          const incoming = next[0];
          if (incoming != null) onChange(incoming);
        }}
        aria-label={label}
      >
        <Slider.Track className="relative h-1.5 grow rounded-full bg-border">
          <Slider.Range className="absolute h-full rounded-full bg-primary" />
        </Slider.Track>
        <Slider.Thumb className="block size-7 rounded-full border-2 border-bg bg-fg" />
      </Slider.Root>
    </div>
  );
}
