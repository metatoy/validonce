// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

// Builds the README banner (assets/brand/banner/readme-banner-{light,dark}.png): the lockup with the stacks it
// connects. Backends on the left feed the OpenAPI document at the top; frontends on the right read it. The
// lockup (mark, outlined wordmark, tagline) comes from assets/brand/banner/lockup-banner-<theme>.svg.
//
//   node scripts/make-banner.mjs     # writes readme-banner-{light,dark}.svg and .png (2x, needs rsvg-convert)
//
// Edit BACKENDS, FRONTENDS and FOOTER below when support changes (docs/releasing.md, step 6). A planned target
// can be drawn dashed in grey with `planned: true`.

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "assets", "brand", "banner");

const BACKENDS = [
  { label: "Kubernetes", sub: "CRD · CEL rules" },
  { label: "ASP.NET Core", sub: "C# · FluentValidation" },
  { label: "FastAPI", sub: "Python · Pydantic" },
  { label: "Fastify / NestJS", sub: "TypeScript · TypeBox" },
  { label: "Go", sub: "Huma" },
  { label: "Spring Boot", sub: "Java · Kotlin" },
];
const FRONTENDS = [
  { label: "React", sub: "react-hook-form" },
  { label: "TanStack Form", sub: "React" },
  { label: "React Native", sub: "Expo · Hermes" },
  { label: "Angular", sub: "Signal & Reactive" },
  { label: "Vue", sub: "VeeValidate" },
  { label: "Web Components", sub: "ElementInternals" },
];
// The line under everything. Set to "" for the old supported / planned legend.
const FOOTER =
  "131 shared conformance cases · C# · Python · TypeScript · Go · Java · Zod or any Standard Schema validator";

const THEMES = {
  light: { bg: "#e8e2d2", on: "#4f7a17", off: "#a39d90", line: "#8f897c", text: "#231f20", sub: "#6e6a63" },
  dark: { bg: "#231f20", on: "#8dc63f", off: "#858075", line: "#8a857b", text: "#f2efe6", sub: "#a6a298" },
};

const W = 830;
const H = 300;
const CHIP_W = 138;
const CHIP_H = 34;
const MONO = "JetBrains Mono, SF Mono, Menlo, ui-monospace, monospace";
const SANS = "Inter, -apple-system, Segoe UI, Helvetica, Arial, sans-serif";
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

function chip(x, y, item, t) {
  const color = item.planned ? t.off : t.on;
  const dash = item.planned ? ` stroke-dasharray="4 3"` : "";
  const cx = x + CHIP_W / 2;
  const labelY = item.sub ? y + 15 : y + 21.5;
  return [
    `<rect x="${x}" y="${y}" width="${CHIP_W}" height="${CHIP_H}" rx="8" fill="${t.bg}" stroke="${color}" stroke-width="1.6"${dash}/>`,
    `<text x="${cx}" y="${labelY}" text-anchor="middle" font-family="${SANS}" font-size="12.5" font-weight="700" fill="${item.planned ? t.off : t.text}">${esc(item.label)}</text>`,
    item.sub
      ? `<text x="${cx}" y="${y + 27.5}" text-anchor="middle" font-family="${MONO}" font-size="9" fill="${item.planned ? t.off : t.sub}">${esc(item.sub)}</text>`
      : "",
  ].join("");
}

// One side: chips in a column, each joined to a vertical bus that rises to the hub's row.
function side(items, chipX, busX, hubY, t, toHub) {
  // with all six chips per side the first sits on the hub's row, as in the v4 banner
  const top = items.length > 5 ? 16 : 66;
  const bottom = FOOTER ? 30 : 22;
  const gap = (H - bottom - top - CHIP_H * items.length) / (items.length - 1);
  const out = [];
  const ys = items.map((_, i) => top + i * (CHIP_H + gap));
  const chipEdge = chipX < W / 2 ? chipX + CHIP_W : chipX;
  // bus: solid down to the last supported chip, dashed beyond it
  const lastOn = Math.max(...items.map((it, i) => (it.planned ? -1 : i)));
  const yOn = ys[lastOn] + CHIP_H / 2;
  out.push(`<path d="M${busX} ${hubY} V${yOn}" stroke="${t.line}" stroke-width="1.6" fill="none"/>`);
  out.push(`<path d="M${busX} ${yOn} V${ys[ys.length - 1] + CHIP_H / 2}" stroke="${t.off}" stroke-width="1.4" stroke-dasharray="4 3" fill="none"/>`);
  items.forEach((it, i) => {
    const y = ys[i] + CHIP_H / 2;
    const color = it.planned ? t.off : t.line;
    const dash = it.planned ? ` stroke-dasharray="4 3"` : "";
    out.push(`<path d="M${chipEdge} ${y} H${busX}" stroke="${color}" stroke-width="1.4"${dash} fill="none"/>`);
    // frontends read the rules: an arrowhead where a supported frontend joins its bus
    if (toHub === false && !it.planned) out.push(`<path d="M${chipEdge - 1} ${y} l-7 -4.5 v9 z" fill="${t.line}"/>`);
    out.push(chip(chipX, ys[i], it, t));
  });
  return out.join("");
}

function banner(theme) {
  const t = THEMES[theme];
  const lockupSrc = readFileSync(join(dir, `lockup-banner-${theme}.svg`), "utf8");
  // everything inside the old banner except its background rect and metadata
  const inner = lockupSrc
    .replace(/^[\s\S]*?<rect[^>]*\/>/, "")
    .replace(/<metadata[\s\S]*$/, "")
    .replace(/<\/svg>\s*$/, "");
  // the old lockup spans x 300..990, y 88..232 of a 1280x320 canvas: fit it between the two buses
  const s = 0.62;
  const lx = W / 2 - 645 * s;
  const ly = 182 - 160 * s;

  const hubW = 176;
  const hubX = W / 2 - hubW / 2;
  const hubY = 14;
  const hubMid = hubY + 20;
  const leftBus = 170;
  const rightBus = W - 170;
  const arrow = (x, y, dir) =>
    `<path d="M${x} ${y} l${-7 * dir} -4.5 v9 z" fill="${t.line}"/>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="title">
<title id="title">validonce: write rules once, enforce them everywhere. Rules from ${esc(BACKENDS.map((b) => b.label).join(", "))} travel through the OpenAPI document to ${esc(FRONTENDS.map((f) => f.label).join(", "))} forms.</title>
<rect width="${W}" height="${H}" fill="${t.bg}"/>
<path d="M${leftBus} ${hubMid} H${hubX - 2}" stroke="${t.line}" stroke-width="1.6" fill="none"/>${arrow(hubX - 1, hubMid, 1)}
<path d="M${hubX + hubW} ${hubMid} H${rightBus}" stroke="${t.line}" stroke-width="1.6" fill="none"/>
${side(BACKENDS, 16, leftBus, hubMid, t, true)}
${side(FRONTENDS, W - 16 - CHIP_W, rightBus, hubMid, t, false)}
<rect x="${hubX}" y="${hubY}" width="${hubW}" height="40" rx="9" fill="${t.bg}" stroke="${t.on}" stroke-width="2"/>
<text x="${W / 2}" y="${hubY + 18}" text-anchor="middle" font-family="${SANS}" font-size="13.5" font-weight="700" fill="${t.text}">OpenAPI</text>
<text x="${W / 2}" y="${hubY + 31}" text-anchor="middle" font-family="${MONO}" font-size="9.5" fill="${t.on}">x-validonce rules</text>
<g transform="translate(${lx.toFixed(2)} ${ly.toFixed(2)}) scale(${s})">${inner}</g>
${FOOTER
  ? `<text x="${W / 2}" y="${H - 11}" text-anchor="middle" font-family="${MONO}" font-size="9" fill="${t.sub}">${esc(FOOTER)}</text>`
  : `<g font-family="${MONO}" font-size="9" fill="${t.sub}">
<rect x="${W / 2 - 112}" y="${H - 22}" width="18" height="9" rx="3" fill="none" stroke="${t.on}" stroke-width="1.4"/><text x="${W / 2 - 89}" y="${H - 14.5}">supported</text>
<rect x="${W / 2 + 6}" y="${H - 22}" width="18" height="9" rx="3" fill="none" stroke="${t.off}" stroke-width="1.4" stroke-dasharray="3 2"/><text x="${W / 2 + 29}" y="${H - 14.5}">planned</text>
</g>`}
</svg>
`;
}

for (const theme of ["light", "dark"]) {
  const svg = join(dir, `readme-banner-${theme}.svg`);
  writeFileSync(svg, banner(theme));
  execFileSync("rsvg-convert", ["-z", "2", svg, "-o", svg.replace(/\.svg$/, ".png")]);
}
console.log(`wrote readme-banner-{light,dark}.{svg,png} in ${dir}`);
