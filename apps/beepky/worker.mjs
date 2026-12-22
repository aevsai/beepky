const releases = 'https://github.com/aevsai/beepky/releases';

const installers = {
  '/download/mac': 'aarch64.dmg',
  '/download/windows': 'x64-setup.exe',
  '/download/linux': 'amd64.deb',
};
const updates = {
  'darwin/aarch64': 'aarch64.app.tar.gz',
  'windows/x86_64': 'x64-setup.exe',
  'linux/x86_64': 'amd64.deb',
};
const updateHeaders = { 'Cache-Control': 'no-store', Vary: 'X-Beepky-Update-Stream' };
const compare = (a, b) => a.localeCompare(b, 'en', { numeric: true });

async function github(url) {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'beepky.app' },
    cf: { cacheEverything: true, cacheTtlByStatus: { 200: 300, '400-599': -1 } },
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error(`GitHub releases: ${response.status}`);
  return response;
}

export default {
  async fetch(request) {
    const path = new URL(request.url).pathname;
    const update = /^\/api\/releases\/update\/([^/]+\/[^/]+)\/(\d+\.\d+\.\d+(-preview)?)$/.exec(path);
    const suffix = update ? updates[update[1]] : installers[path];
    if (!suffix) return new Response(null, { status: 404 });
    if (!['GET', 'HEAD'].includes(request.method)) {
      return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
    }

    // Preview has its own bundle. Production preview also accepts staged Main builds.
    const preview = Boolean(update?.[3]);
    const staged = update && request.headers.get('X-Beepky-Update-Stream') === 'production-preview';
    try {
      // Main releases use --latest=false, so GitHub's /latest can lag behind.
      const response = await github('https://api.github.com/repos/aevsai/beepky/releases');
      let latest;
      for (const { tag_name, draft, prerelease, assets } of await response.json()) {
        const version = /^editor-v(\d+\.\d+\.\d+(?:-preview)?)$/.exec(tag_name)?.[1];
        if (!version || draft || version.endsWith('-preview') !== preview) continue;
        if (prerelease && !preview && !staged) continue;
        if (update && compare(version, update[2]) <= 0) continue;
        if (latest && compare(version, latest.version) <= 0) continue;
        const file = `${preview ? 'Beepky-Preview' : 'Beepky'}_${version}_${suffix}`;
        const uploaded = name => assets.some(asset => asset.name === name && asset.state === 'uploaded');
        if (!uploaded(file) || (update && !uploaded(`${file}.sig`))) continue;
        latest = { version, url: `${releases}/download/${tag_name}/${file}` };
      }
      if (!update) return Response.redirect(latest?.url ?? releases, 302);
      if (!latest) return new Response(null, { status: 204, headers: updateHeaders });
      const signatureFile = await github(`${latest.url}.sig`);
      const signature = (await signatureFile.text()).trim();
      if (!signature) throw new Error('Empty update signature');
      return Response.json({ ...latest, signature }, { headers: updateHeaders });
    } catch (error) {
      console.error('Installer lookup failed', error);
      if (update) return new Response(null, { status: 503, headers: updateHeaders });
      return Response.redirect(releases, 302);
    }
  },
};
