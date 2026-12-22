import { Select } from "@base-ui/react/select";
import { Check, ChevronDown } from "lucide-react";
import { useRef } from "react";

export function SelectField({
  label,
  value,
  options,
  onChange,
  disabled,
  disabledValue,
  hideLabel,
}: {
  label: string;
  value: string;
  options: Record<string, string>;
  onChange: (value: string) => void;
  disabled?: boolean;
  disabledValue?: string;
  hideLabel?: boolean;
}) {
  // A body portal would sit behind a modal <dialog> and be inert.
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <Select.Root
      items={options}
      value={value}
      disabled={disabled}
      onValueChange={(next) => next !== null && onChange(next)}
    >
      <label>
        {!hideLabel && label}
        <Select.Trigger
          className="md-select"
          aria-label={label}
          ref={(node) => {
            dialog.current = node?.closest("dialog") ?? null;
          }}
        >
          <Select.Value />
          <ChevronDown aria-hidden="true" />
        </Select.Trigger>
      </label>
      <Select.Portal container={dialog}>
        <Select.Positioner
          positionMethod="fixed"
          align="end"
          sideOffset={4}
          alignItemWithTrigger={false}
        >
          <Select.Popup className="md-select-menu" aria-label={label}>
            {Object.entries(options).map(([key, text]) => (
              <Select.Item
                key={key}
                value={key}
                disabled={key === disabledValue}
              >
                <Select.ItemText>{text}</Select.ItemText>
                <Select.ItemIndicator>
                  <Check aria-hidden="true" />
                </Select.ItemIndicator>
              </Select.Item>
            ))}
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  );
}
