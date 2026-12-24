// Keep the source readable while the renderer loads, including when offline.
export default {
  async render(latex, element, options) {
    element.textContent = latex;
    try {
      const { default: katex } = await import("katex/dist/katex.mjs");
      katex.render(latex, element, options);
    } catch {
      element.textContent = latex;
    }
  },
};
