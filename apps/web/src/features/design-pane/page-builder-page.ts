import rocket from "@phosphor-icons/core/assets/regular/rocket.svg?raw";
import shieldCheck from "@phosphor-icons/core/assets/regular/shield-check.svg?raw";
import lightning from "@phosphor-icons/core/assets/regular/lightning.svg?raw";
import selection from "@phosphor-icons/core/assets/regular/selection.svg?raw";
import eye from "@phosphor-icons/core/assets/regular/eye.svg?raw";
import cornersOut from "@phosphor-icons/core/assets/regular/corners-out.svg?raw";
import code from "@phosphor-icons/core/assets/regular/code.svg?raw";
import paintBrush from "@phosphor-icons/core/assets/regular/paint-brush.svg?raw";
import gear from "@phosphor-icons/core/assets/regular/gear.svg?raw";
import stack from "@phosphor-icons/core/assets/regular/stack.svg?raw";
import squaresFour from "@phosphor-icons/core/assets/regular/squares-four.svg?raw";

/** GrapesJS draws its panel buttons with Font Awesome classes, a font Space never loads (cssIcons ""): each button gets an inline icon instead. */
export const PANEL_ICONS: Record<string, Record<string, string>> = {
  options: { "sw-visibility": selection, preview: eye, fullscreen: cornersOut, "export-template": code },
  views: { "open-sm": paintBrush, "open-tm": gear, "open-layers": stack, "open-blocks": squaresFour },
};

/** The Design pane page builder's project (GrapesJS), kept per pane in this browser like the whiteboard. */
export const pageBuilderKey = (paneId: string) => `space:design:pagebuilder:${paneId}`;

/** CDN builds of the canvas kits, so an exported page renders anywhere; majors match apps/web/package.json. */
const EXPORT_HEAD = [
  '<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/daisyui@5/daisyui.css">',
  '<script src="https://cdn.jsdelivr.net/npm/@unocss/runtime@66/uno.global.js"></script>',
  '<script src="https://cdn.jsdelivr.net/npm/swiper@14/swiper-element-bundle.min.js"></script>',
].join("\n");

/** One standalone HTML document from the builder's HTML (GrapesJS wraps it in <body>) and CSS. */
export function pageDocument(html: string, css: string): string {
  const body = /^\s*<body[\s>]/i.test(html) ? html : `<body>${html}</body>`; // format: html
  return `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>Page</title>\n${EXPORT_HEAD}\n<style>${css}</style>\n</head>\n${body}\n</html>\n`;
}

const icon = (svg: string) => svg.replace("<svg ", '<svg width="32" height="32" class="text-primary" ');

/** Blocks: daisyUI components, UnoCSS utilities for layout, a Swiper carousel and Phosphor icons. */
export const PAGE_BLOCKS = [
  { id: "hero", label: "Hero", category: "daisyUI", content: '<section class="hero min-h-[50vh] bg-base-200"><div class="hero-content text-center"><div class="max-w-md"><h1 class="text-5xl font-bold">Your headline</h1><p class="py-6">Say what this page is for in one line.</p><a class="btn btn-primary" href="#">Get started</a></div></div></section>' },
  { id: "card", label: "Card", category: "daisyUI", content: '<div class="card bg-base-100 w-80 shadow-sm m-4"><div class="card-body"><h2 class="card-title">Card title</h2><p>A short description.</p><div class="card-actions justify-end"><a class="btn btn-primary" href="#">Open</a></div></div></div>' },
  { id: "button", label: "Button", category: "daisyUI", content: '<a class="btn btn-primary" href="#">Button</a>' },
  { id: "columns", label: "Two columns", category: "UnoCSS", content: '<div class="grid gap-6 p-8 md:grid-cols-2"><div class="p-6 rounded-xl bg-base-200">Left</div><div class="p-6 rounded-xl bg-base-200">Right</div></div>' },
  { id: "features", label: "Features", category: "Phosphor", content: `<div class="grid gap-6 p-8 md:grid-cols-3">${[{ svg: rocket, title: "Fast" }, { svg: shieldCheck, title: "Safe" }, { svg: lightning, title: "Simple" }].map(({ svg, title }) => `<div class="flex flex-col items-center gap-2 text-center">${icon(svg)}<h3 class="text-lg font-bold">${title}</h3><p>One line about it.</p></div>`).join("")}</div>` },
  { id: "carousel", label: "Carousel", category: "Swiper", content: '<swiper-container pagination="true" navigation="true" style="height:320px">' + [1, 2, 3].map((n) => `<swiper-slide class="grid place-items-center bg-base-300 text-3xl font-bold">Slide ${n}</swiper-slide>`).join("") + "</swiper-container>" },
];
