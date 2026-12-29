import { Select } from "@base-ui/react/select";
import { Check, ChevronDown } from "lucide-react";
import { useId, useRef } from "react";

export function SelectField({
  label,
  description,
  value,
  options,
  onChange,
  disabled,
  disabledValue,
  hideLabel,
}: {
  label: string;
  description?: string;
  value: string;
  options: Record<string, string>;
  onChange: (value: string) => void;
  disabled?: boolean;
  disabledValue?: string;
  hideLabel?: boolean;
}) {
  // A body portal would sit behind a modal <dialog> and be inert.
  const dialog = useRef<HTMLDialogElement>(null);
  const descriptionId = useId();
  return (
    <Select.Root
      items={options}
      value={value}
      disabled={disabled}
      onValueChange={(next) => next !== null && onChange(next)}
    >
      <label>
        {!hideLabel &&
          (description ? (
            <span>
              {label}
              <small id={descriptionId}>{description}</small>
            </span>
          ) : (
            label
          ))}
        <Select.Trigger
          className="md-select"
          aria-label={label}
          aria-describedby={
            description && !hideLabel ? descriptionId : undefined
          }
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
