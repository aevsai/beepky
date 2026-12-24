import {
  Bookmark,
  Briefcase,
  Calendar,
  Camera,
  Check,
  FileSpreadsheet,
  FolderOpen,
  GitBranch,
  Heart,
  Lightbulb,
  ListTree,
  MapPin,
  PenLine,
  Plug,
  SquareDashedMousePointer,
  Star,
  Workflow,
} from "lucide-react";

export const pageIcons = {
  folder: FolderOpen,
  book: ListTree,
  pen: PenLine,
  diagram: Workflow,
  table: FileSpreadsheet,
  git: GitBranch,
  note: SquareDashedMousePointer,
  plug: Plug,
  star: Star,
  heart: Heart,
  idea: Lightbulb,
  calendar: Calendar,
  bookmark: Bookmark,
  camera: Camera,
  place: MapPin,
  work: Briefcase,
};
export const pageColors = {
  yellow: "#ffc839",
  purple: "#b9a2ff",
  blue: "#9ad5ff",
  green: "#83d9a8",
  coral: "#ff9b79",
  pink: "#ffb1d5",
  teal: "#75d9dc",
  peach: "#ffd48b",
};

export function glyph(value: string) {
  const [name, color, extra] = value.split(":");
  if (
    extra !== undefined ||
    !Object.hasOwn(pageIcons, name) ||
    !Object.hasOwn(pageColors, color)
  )
    return;
  return {
    Icon: pageIcons[name as keyof typeof pageIcons],
    color: pageColors[color as keyof typeof pageColors],
  };
}
