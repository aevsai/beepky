const releases = 'https://github.com/aevsai/beepky/releases';

export default {
  async fetch(request) {
    if (new URL(request.url).pathname !== '/download/mac') return new Response(null, { status: 404 });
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
        const dmg = `Beepky_${version}_aarch64.dmg`;
        if (assets.some(asset => asset.name === dmg && asset.state === 'uploaded')) {
          return Response.redirect(`${releases}/download/${tag_name}/${dmg}`, 302);
        }
      }
    } catch (error) {
      console.error('Mac download lookup failed', error);
    }
    return Response.redirect(`${releases}/latest`, 302);
  },
};
