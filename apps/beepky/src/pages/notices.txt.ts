/// <reference types="astro/client" />
const notices = import.meta.glob<string>([
  '../../../editor/public/licenses/*.txt',
  '../../../../packages/ui/src/assets/fonts/*-OFL.txt',
], { query: '?raw', import: 'default', eager: true });

export function GET() {
  return new Response(Object.values(notices).join('\n\n'), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
