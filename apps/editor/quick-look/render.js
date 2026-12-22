// Quick Look needs inert HTML: no navigation, raw tags, or image requests.
(source) => {
  const renderer = new marked.Renderer();
  const text = renderer.text.bind(renderer);
  renderer.text = (token) => text({ ...token, escaped: false });
  renderer.html = renderer.image = ({ text: value }) => text({ text: value });
  renderer.link = ({ tokens }) =>
    `<span>${renderer.parser.parseInline(tokens)}</span>`;
  return `<!doctype html>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>
  :root { color-scheme: light dark }
  body { margin: auto; padding: 24px 32px; max-width: 46em; font: 16px/1.55 system-ui; overflow-wrap: anywhere }
  h1, h2, h3, h4 { line-height: 1.25; letter-spacing: -.02em }
  body > :first-child { margin-top: 0 }
  span { color: LinkText }
  code { font: .9em ui-monospace, monospace; background: #8882; border-radius: 4px; padding: .12em .3em }
  pre { background: #8882; border-radius: 8px; padding: 12px; white-space: pre-wrap }
  pre code { background: none; padding: 0 }
  blockquote { margin-left: 0; border-left: 3px solid #8886; padding-left: 1em }
  table { border-collapse: collapse }
  td, th { padding: .3em .6em; border: 1px solid #8886 }
</style>
<body>${marked.parse(source, { renderer, breaks: true })}</body>`;
};
