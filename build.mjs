import { copyFile, mkdir } from "node:fs/promises";

const output = new URL("./public-site/", import.meta.url);
await mkdir(output, { recursive: true });
await Promise.all(["index.html", "gestion.html", "styles.css", "app.js", "gestion.js", "shared.js", "browser-store.js"].map((filename) => {
  return copyFile(new URL(filename, import.meta.url), new URL(filename, output));
}));
