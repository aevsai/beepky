const releases = 'https://github.com/aevsai/beepky/releases';

const installers = {
  '/download/mac': 'aarch64.dmg',
  '/download/windows': 'x64-setup.exe',
  '/download/linux': 'amd64.deb',
};

export default {
  async fetch(request) {
    const suffix = installers[new URL(request.url).pathname];
    if (!suffix) return new Response(null, { status: 404 });
    if (!['GET', 'HEAD'].includes(request.method)) {
      return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
    }

    // Main releases use --latest=false, so GitHub's /latest can lag behind.
    try {
      const response = await fetch('https://api.github.com/repos/aevsai/beepky/releases', {
        headers: { 'User-Agent': 'beepky.app' },
        cf: { cacheEverything: true, cacheTtlByStatus: { 200: 300, '400-599': -1 } },
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new Error(`GitHub releases: ${response.status}`);
      for (const { tag_name, draft, prerelease, assets } of await response.json()) {
        const version = /^editor-v(\d+\.\d+\.\d+)$/.exec(tag_name)?.[1];
        if (!version || draft || prerelease) continue;
        const file = `Beepky_${version}_${suffix}`;
        if (assets.some(asset => asset.name === file && asset.state === 'uploaded')) {
          return Response.redirect(`${releases}/download/${tag_name}/${file}`, 302);
        }
      }
    } catch (error) {
      console.error('Installer lookup failed', error);
    }
    return Response.redirect(releases, 302);
  },
};
