import { Folder } from "lucide-react";

export function locationEmoji(input: string) {
  return new Intl.Segmenter().segment(input.trim()).containing(0)?.segment;
}

export async function locationLogo(file: File) {
  if (
    !["image/png", "image/jpeg", "image/webp"].includes(file.type) ||
    file.size > 5 * 1024 * 1024
  )
    throw new Error("Choose a PNG, JPEG or WebP under 5 MB.");
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    const scale = 64 / Math.max(image.width, image.height);
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas
      .getContext("2d")!
      .drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL();
  } finally {
    image.close();
  }
}

export function LocationIcon({ icon }: { icon?: string }) {
  if (!icon) return <Folder className="size-4 shrink-0" strokeWidth={1.75} />;
  if (icon.startsWith("data:image/png;base64,")) {
    return (
      <img
        alt=""
        className="size-4 shrink-0 rounded-sm object-contain"
        src={icon}
      />
    );
  }
  return (
    <span
      aria-hidden
      className="grid size-4 shrink-0 place-items-center overflow-hidden leading-none"
    >
      {icon}
    </span>
  );
}
