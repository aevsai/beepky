import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import {
  BookOpen02Icon,
  BookOpenIcon,
  BookSearchIcon,
  BookTextIcon,
  ChatGptIcon,
  ChevronRightIcon,
  CircleArrowDown02Icon,
  ClaudeIcon,
  CloudIcon,
  CodeIcon,
  Copy01Icon,
  EllipsisIcon,
  FilesIcon,
  FileTextIcon,
  Folder03Icon,
  FolderIcon,
  FolderOpenIcon,
  FolderPlusIcon,
  FolderSyncIcon,
  GitBranchIcon,
  GoogleSheetIcon,
  Heading01Icon,
  Heading02Icon,
  Heading03Icon,
  HistoryIcon,
  HotspotIcon,
  HotspotOfflineIcon,
  ItalicIcon,
  LaptopIcon,
  ListFilterIcon,
  ListIcon,
  ListOrderedIcon,
  ListTreeIcon,
  Note01Icon,
  NoteEditIcon,
  PackageIcon,
  PackageOpenIcon,
  PanelLeftCloseIcon,
  PiIcon,
  PlusIcon,
  QuoteIcon,
  RefreshCwIcon,
  SidebarLeftIcon,
  SquarePenIcon,
  StrikethroughIcon,
  TableIcon,
  TextBoldIcon,
  UserRoundSearchIcon,
  WhiteboardIcon,
} from "@hugeicons/core-free-icons";

function icon(glyph: IconSvgElement) {
  return function Icon({ className }: { className?: string }) {
    return (
      <HugeiconsIcon
        icon={glyph}
        className={className}
        strokeWidth={1.75}
        aria-hidden="true"
      />
    );
  };
}

export const ArrowDownCircle = icon(CircleArrowDown02Icon);
export const Bold = icon(TextBoldIcon);
export const Book = icon(BookTextIcon);
export const BookExpanded = icon(BookOpen02Icon);
export const BookOpen = icon(BookOpenIcon);
export const BookSearch = icon(BookSearchIcon);
export const ChatGpt = icon(ChatGptIcon);
export const ChevronRight = icon(ChevronRightIcon);
export const Claude = icon(ClaudeIcon);
export const Cloud = icon(CloudIcon);
export const Code = icon(CodeIcon);
export const Copy = icon(Copy01Icon);
export const Ellipsis = icon(EllipsisIcon);
export const Files = icon(FilesIcon);
export const FileSpreadsheet = icon(GoogleSheetIcon);
export const FileText = icon(FileTextIcon);
export const Folder = icon(FolderIcon);
export const FolderExpanded = icon(Folder03Icon);
export const FolderOpen = icon(FolderOpenIcon);
export const FolderPlus = icon(FolderPlusIcon);
export const FolderSync = icon(FolderSyncIcon);
export const GitBranch = icon(GitBranchIcon);
export const Heading1 = icon(Heading01Icon);
export const Heading2 = icon(Heading02Icon);
export const Heading3 = icon(Heading03Icon);
export const History = icon(HistoryIcon);
export const Hotspot = icon(HotspotIcon);
export const HotspotOffline = icon(HotspotOfflineIcon);
export const Italic = icon(ItalicIcon);
export const Laptop = icon(LaptopIcon);
export const List = icon(ListIcon);
export const ListFilter = icon(ListFilterIcon);
export const ListOrdered = icon(ListOrderedIcon);
export const ListTree = icon(ListTreeIcon);
export const Note = icon(Note01Icon);
export const NotebookPen = icon(NoteEditIcon);
export const PanelLeft = icon(SidebarLeftIcon);
export const PanelLeftClose = icon(PanelLeftCloseIcon);
export const Pi = icon(PiIcon);
export const Plus = icon(PlusIcon);
export const Quote = icon(QuoteIcon);
export const RefreshCw = icon(RefreshCwIcon);
export const Space = icon(PackageIcon);
export const SpaceOpen = icon(PackageOpenIcon);
export const SquarePen = icon(SquarePenIcon);
export const Strikethrough = icon(StrikethroughIcon);
export const Table = icon(TableIcon);
export const UserRoundSearch = icon(UserRoundSearchIcon);
export const Whiteboard = icon(WhiteboardIcon);
