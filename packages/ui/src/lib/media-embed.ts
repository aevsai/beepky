export function videoType(path: string) {
  const ext = /\.(\w+)$/.exec(path)?.[1]?.toLowerCase();
  if (ext === "mov") return "video/quicktime";
  if (ext === "webm") return "video/webm";
  if (ext === "mp4" || ext === "m4v") return "video/mp4";
}

// Documents supply identifiers, never a live frame, its permissions or its CSS.
function https(value: string) {
  if (!/^https:\/\/[^\s\\<>]+$/i.test(value) || !URL.canParse(value)) return;
  const url = new URL(value);
  if (!url.username && !url.password && !url.port) return url;
}

function player(url: URL, iframe: boolean) {
  const { hostname, pathname, searchParams: params } = url;
  const path = pathname.replace(/\/$/, "");
  const host = hostname.replace(/^www\./, "");
  const result = (
    provider: string,
    src: string,
    href = url.href,
    height = 315,
  ) => ({ provider, src, href, height });

  if (
    [
      "youtube.com",
      "m.youtube.com",
      "youtube-nocookie.com",
      "youtu.be",
    ].includes(host)
  ) {
    const id =
      /^\/embed\/([\w-]{11})$/.exec(path)?.[1] ??
      (!iframe &&
        (host === "youtu.be"
          ? path.slice(1)
          : path === "/watch"
            ? params.get("v")
            : /^\/(?:shorts|live)\/([\w-]{11})$/.exec(path)?.[1]));
    if (!id || !/^[\w-]{11}$/.test(id)) return;
    const time = params.get("start") ?? params.get("t") ?? "";
    const start = /^(\d{1,8})s?$/.exec(time)?.[1];
    const video = id + (start ? `?start=${start}` : "");
    // Custom WebView schemes send no HTTPS Referer to YouTube (player error 153).
    return result(
      "YouTube",
      location.protocol === "tauri:"
        ? `https://beepky.app/youtube/#${video}`
        : `https://www.youtube-nocookie.com/embed/${video}`,
      `https://www.youtube.com/watch?v=${id}${start ? `&t=${start}s` : ""}`,
    );
  }
  if (host === "vimeo.com" || hostname === "player.vimeo.com") {
    const match = /^\/(?:video\/)?(\d+)(?:\/([\da-f]+))?$/i.exec(path);
    if (!match) return;
    const hash = match[2] ?? params.get("h");
    const key = hash && /^[\da-f]+$/i.test(hash) ? hash : "";
    return result(
      "Vimeo",
      `https://player.vimeo.com/video/${match[1]}?dnt=1${key ? `&h=${key}` : ""}`,
      `https://vimeo.com/${match[1]}${key ? `/${key}` : ""}`,
    );
  }
  if (host === "loom.com") {
    const id = /^\/(?:share|embed)\/([\w-]+)$/.exec(path)?.[1];
    if (id)
      return result(
        "Loom",
        `https://www.loom.com/embed/${id}`,
        `https://www.loom.com/share/${id}`,
      );
  }
  if (host === "figma.com" || hostname === "embed.figma.com") {
    const file = path === "/embed" ? https(params.get("url") ?? "") : url;
    if (
      !file ||
      !/^(?:www\.|embed\.)?figma\.com$/.test(file.hostname) ||
      !/^\/(?:design|file|proto|board|slides)\/[\w-]+(?:\/[^/]*)?\/?$/.test(
        file.pathname,
      )
    )
      return;
    const src = new URL(
      `https://embed.figma.com${file.pathname.replace(/^\/file\//, "/design/")}`,
    );
    src.searchParams.set("embed-host", "share");
    for (const key of ["node-id", "starting-point-node-id", "page-id"]) {
      const value = file.searchParams.get(key);
      if (value) src.searchParams.set(key, value);
    }
    return result(
      "Figma",
      src.href,
      `https://www.figma.com${file.pathname}${file.search}`,
      420,
    );
  }
  if (hostname === "open.spotify.com") {
    const item =
      /^\/(?:intl-[a-z-]+\/)?(?:embed\/)?((?:track|album|playlist|artist|episode|show)\/[a-zA-Z0-9]+)$/.exec(
        path,
      )?.[1];
    if (item)
      return result(
        "Spotify",
        `https://open.spotify.com/embed/${item}`,
        `https://open.spotify.com/${item}`,
        /^(track|episode)\//.test(item) ? 152 : 352,
      );
  }
  if (
    host === "soundcloud.com" ||
    (hostname === "w.soundcloud.com" && path === "/player")
  ) {
    const item =
      hostname === "w.soundcloud.com" ? https(params.get("url") ?? "") : url;
    if (!item) return;
    const valid =
      item.hostname === "api.soundcloud.com"
        ? /^\/(tracks|playlists)\/\d+\/?$/.test(item.pathname)
        : /^(?:www\.)?soundcloud\.com$/.test(item.hostname) &&
          /^\/[\w-]+\/(?:sets\/)?[\w-]+\/?$/.test(item.pathname);
    if (!valid) return;
    const target = item.origin + item.pathname;
    return result(
      "SoundCloud",
      `https://w.soundcloud.com/player/?url=${encodeURIComponent(target)}&auto_play=false`,
      target,
      166,
    );
  }
  if (host === "google.com" || hostname === "maps.google.com") {
    const base = "https://www.google.com/maps";
    const data = params.get("pb");
    if (path === "/maps/embed" && data?.startsWith("!"))
      return result(
        "Google Maps",
        `${base}/embed?pb=${encodeURIComponent(data)}`,
        url.href,
        400,
      );
    if (
      !/^\/maps(?:\/|$)/.test(path) &&
      !(hostname === "maps.google.com" && !path)
    )
      return;
    const place = /^\/maps\/(?:place|search)\/([^/]+)/.exec(path)?.[1];
    const query =
      params.get("q") ||
      params.get("query") ||
      (place && new URLSearchParams(`q=${place}`).get("q")) ||
      /\/@(-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?)/.exec(path)?.[1];
    if (query) {
      const href = `${base}?q=${encodeURIComponent(query)}`;
      return result("Google Maps", `${href}&output=embed`, href, 400);
    }
  }
  if (host === "codepen.io") {
    const match = /^\/([\w-]+)\/(?:pen|embed|full)\/([\w-]+)$/.exec(path);
    if (match)
      return result(
        "CodePen",
        `https://codepen.io/${match[1]}/embed/${match[2]}`,
        `https://codepen.io/${match[1]}/pen/${match[2]}`,
        400,
      );
  }
  if (host === "codesandbox.io") {
    const match = /^\/(s|embed|p\/sandbox|p\/embed)\/([\w-]+)$/.exec(path);
    if (match) {
      const modern = match[1]!.startsWith("p/");
      return result(
        "CodeSandbox",
        `https://codesandbox.io/${modern ? "p/" : ""}embed/${match[2]}`,
        `https://codesandbox.io/${modern ? "p/sandbox" : "s"}/${match[2]}`,
        420,
      );
    }
  }
}

export function mediaEmbed(raw: string) {
  let frame: Element | null = null;
  let src = raw.trim();
  if (/^<iframe\s[^>]*>\s*<\/iframe\s*>$/i.test(src)) {
    const template = document.createElement("template");
    template.innerHTML = src;
    frame = template.content.firstElementChild;
    if (!frame) return;
    src = frame.getAttribute("src")?.trim() ?? "";
  }
  const url = https(src);
  const media = url && player(url, !!frame);
  if (!media) return;
  const dimension = (name: string, fallback: number) => {
    const value = Number(frame?.getAttribute(name));
    return Number.isInteger(value) && value >= 100 && value <= 4096
      ? value
      : fallback;
  };
  return {
    ...media,
    title:
      frame?.getAttribute("title")?.trim() ||
      (media.provider === "YouTube" ? "YouTube video" : media.provider),
    width: dimension("width", 560),
    height: dimension("height", media.height),
    link: frame ? undefined : src,
  };
}
