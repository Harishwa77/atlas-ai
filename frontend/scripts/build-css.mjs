import { compile } from "@tailwindcss/node";
import { Scanner } from "@tailwindcss/oxide";
import { writeFile } from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const appDir = path.join(root, "app");
const sourceFile = path.join(appDir, "globals.css");
const compiler = await compile('@import "tailwindcss";', {
  base: root,
  from: sourceFile,
  onDependency: () => {},
  shouldRewriteUrls: true,
});
const scanner = new Scanner({
  sources: [{ base: appDir, pattern: "**/*", negated: false }],
});
const css = compiler.build(scanner.scan());
await writeFile(path.join(appDir, "tailwind.generated.css"), css, "utf8");
console.log(`Generated Tailwind CSS (${css.length.toLocaleString()} characters).`);
