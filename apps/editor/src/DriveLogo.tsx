import { Cloud } from "@beepky/ui/icons";

export function DriveLogo({ provider }: { provider?: string }) {
  const props = {
    "aria-hidden": true,
    className: "md-drive-logo",
    width: 20,
    height: 20,
  } as const;
  switch (provider) {
    case "Google Drive":
      return (
        <svg {...props} viewBox="0 0 36 32">
          <path fill="#00ac47" d="M10 1.7.5 18a3.5 3.5 0 0 0 0 3.5L10 21l8-13.8L13 0a3.4 3.4 0 0 0-3 1.7Z" />
          <path fill="#ffba00" d="M23 0a3.4 3.4 0 0 1 3 1.7L35.5 18a3.5 3.5 0 0 1 0 3.5L26 21 18 7.2Z" />
          <path fill="#00832d" d="M10 1.7A3.4 3.4 0 0 1 13 0h10a3.4 3.4 0 0 1 3 1.7Q23-2 20.5 3L18 7.2 15.5 3Q13-2 10 1.7Z" />
          <path fill="#2684fc" d="M10 21h16l5 8.6a4 4 0 0 1-3.5 2H8.5a4 4 0 0 1-3.5-2Z" />
          <path fill="#0066da" d="M.5 21.5 5 29.6 10 21H3a3 3 0 0 1-3-2q0 1.6.5 2.5Z" />
          <path fill="#ea4335" d="m35.5 21.5-4.5 8.1-5-8.6h7a3 3 0 0 0 3-2q0 1.6-.5 2.5Z" />
        </svg>
      );
    case "Dropbox":
      return (
        <svg {...props} viewBox="0 0 32 32" fill="#287cff">
          <path d="m8 1 8 5-8 5-8-5Zm16 0 8 5-8 5-8-5ZM8 11l8 5-8 5-8-5Zm16 0 8 5-8 5-8-5Zm-8 10.7 8 5-8 5-8-5Z" />
        </svg>
      );
    case "OneDrive":
      return (
        <svg {...props} viewBox="0 0 32 32">
          <path fill="#0364b8" d="M6 17a10 10 0 0 1 20-3L17 20Z" />
          <path fill="#0078d4" d="M2 25A9 9 0 0 1 12 11l8 6Z" />
          <path fill="#1490df" d="m16 15 6-2a7 7 0 0 1 8 12H18Z" />
          <path fill="#28a8ea" d="m2 25 14-10 14 10a7 7 0 0 1-5 2H9a9 9 0 0 1-7-2Z" />
        </svg>
      );
    case "iCloud Drive":
      return (
        <svg {...props} viewBox="0 0 32 32" fill="#239cff">
          <path d="M6.5 26a6.5 6.5 0 0 1-2-12.7 5 5 0 0 1 6-4.6A9.2 9.2 0 0 1 27 14a6.1 6.1 0 0 1-1 12Z" />
        </svg>
      );
    default:
      return <Cloud />;
  }
}
