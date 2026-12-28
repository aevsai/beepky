export const guidePath = (path: string) =>
  `/editor/${path.slice(0, -3).toLowerCase().replaceAll(" ", "-")}/`;
