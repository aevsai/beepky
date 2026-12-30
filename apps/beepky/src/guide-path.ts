export const guidePath = (path: string) =>
  `/editor/${path.slice(0, path.lastIndexOf(".")).toLowerCase().replaceAll(" ", "-")}/`;
