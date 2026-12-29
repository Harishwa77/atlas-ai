import { createRequire } from "node:module";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { writeFile } from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const appDir = path.join(root, "app");
const componentsDir = path.join(root, "components");
const sourceFile = path.join(appDir, "globals.css");
const turbopackPkg = realpathSync(path.join(root, "node_modules", "@tailwindcss", "turbopack", "package.json"));
const turbopackReq = createRequire(turbopackPkg);
const { compile } = await import(pathToFileURL(turbopackReq.resolve("@tailwindcss/node")).href);
const { Scanner } = turbopackReq("@tailwindcss/oxide");
const compiler = await compile('@import "tailwindcss";\n@custom-variant dark (&:where(.dark, .dark *));', {
  base: root,
  from: sourceFile,
  onDependency: () => {},
  shouldRewriteUrls: true,
});
const scanner = new Scanner({
  sources: [
    { base: appDir, pattern: "**/*", negated: false },
    { base: componentsDir, pattern: "**/*", negated: false },
  ],
});
const css = compiler.build(scanner.scan());
await writeFile(path.join(appDir, "tailwind.generated.css"), css, "utf8");
console.log(`Generated Tailwind CSS (${css.length.toLocaleString()} characters).`);
