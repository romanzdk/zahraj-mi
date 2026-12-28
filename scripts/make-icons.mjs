import { Resvg } from "@resvg/resvg-js";
import { readFileSync, writeFileSync } from "node:fs";

const svg = readFileSync("public/favicon.svg", "utf8");
for (const value of [192, 512]) {
  const icon = new Resvg(svg, { fitTo: { mode: "width", value }, background: "#1f5f5b" });
  writeFileSync(`public/icon-${value}.png`, icon.render().asPng());
}
