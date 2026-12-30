import { useEffect, useRef, useState } from "react";
import { ImagePlus, X } from "lucide-react";
import { locationEmoji, locationLogo } from "@beepky/ui/location-icon";
import { glyph, pageColors, pageIcons } from "./page-icons";
import { setPageIcon } from "./Metadata";
import type { Board } from "./canvas";

export function PageIcon({ icon }: { icon: string }) {
  const badge = glyph(icon);
  return (
    <i
      className="md-page-icon"
      aria-hidden="true"
      style={{ backgroundColor: badge?.color }}
    >
      {badge ? (
        <badge.Icon />
      ) : icon.startsWith("data:image/png;base64,") ? (
        <img src={icon} alt="" />
      ) : (
        icon
      )}
    </i>
  );
}

type Options = {
  icon?: string;
  save: (icon?: string) => void;
  autoFocus?: boolean;
  page?: boolean;
};

function IconInput({ icon, save, autoFocus, page = false }: Options) {
  const upload = useRef<HTMLInputElement>(null);
  const [emoji, setEmoji] = useState("");
  const [error, setError] = useState("");
  return (
    <div className="md-options md-icon-options">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (emoji.trim()) save(locationEmoji(emoji));
        }}
      >
        <input
          autoFocus={autoFocus}
          aria-label="Emoji"
          placeholder="Paste an emoji"
          maxLength={100}
          value={emoji}
          onChange={(event) => setEmoji(event.currentTarget.value)}
        />
        <button disabled={!emoji.trim()}>Set emoji</button>
      </form>
      <input
        hidden
        ref={upload}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        aria-label={page ? "Choose image" : "Choose logo"}
        onChange={async (event) => {
          const input = event.currentTarget;
          const file = input.files?.[0];
          input.value = "";
          if (!file) return;
          try {
            const image = await locationLogo(file);
            if (input.closest("dialog")?.open) save(image);
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : String(cause));
          }
        }}
      />
      <div className="md-row">
        <button onClick={() => upload.current?.click()}>
          <ImagePlus /> {page ? "Choose image…" : "Choose logo…"}
        </button>
        {icon && <button onClick={() => save()}>Reset icon</button>}
      </div>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

export function PageIconDialog({
  value,
  board,
  icon,
  apply,
  close,
}: {
  value: string;
  board?: Board;
  icon?: string;
  apply: (next: string) => void;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  function save(next?: string) {
    try {
      apply(setPageIcon(value, next, board));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }
  return (
    <dialog
      ref={dialog}
      onClose={close}
      className="md-settings md-icon-settings md-page-icons"
      aria-label="Page icon"
    >
      <header>
        <h2>{icon && <PageIcon icon={icon} />} Page icon</h2>
        <button aria-label="Close page icon" onClick={close}>
          <X />
        </button>
      </header>
      <div className="md-preference-body">
        <IconOptions page icon={icon} save={save} />
        <p>
          {board ? "Saved in the Canvas file." : "Saved in the file’s YAML frontmatter."}{" "}
          Images are embedded as small PNGs.
        </p>
        {error && <p role="alert">{error}</p>}
      </div>
    </dialog>
  );
}

export function IconOptions(props: Options) {
  const { icon, save } = props;
  const [color, setColor] = useState(
    icon && glyph(icon) ? icon.split(":")[1] : "yellow",
  );
  return (
    <>
      <h3>Background color</h3>
      <div className="md-icon-grid">
        {Object.entries(pageColors).map(([name, swatch]) => (
          <button
            key={name}
            aria-label={name}
            title={name}
            aria-pressed={name === color}
            onClick={() => setColor(name)}
          >
            <i style={{ backgroundColor: swatch }} />
          </button>
        ))}
      </div>
      <h3>Choose an icon</h3>
      <div className="md-icon-grid">
        {Object.keys(pageIcons).map((name) => (
          <button
            key={name}
            aria-label={name}
            title={name}
            aria-pressed={icon === `${name}:${color}`}
            onClick={() => save(`${name}:${color}`)}
          >
            <PageIcon icon={`${name}:${color}`} />
          </button>
        ))}
      </div>
      <IconInput {...props} />
    </>
  );
}
