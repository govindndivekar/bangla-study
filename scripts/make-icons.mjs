// Renders the toolbar icon from the app's own Bengali typeface.
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const font = readFileSync('node_modules/@fontsource/noto-serif-bengali/files/noto-serif-bengali-bengali-600-normal.woff2').toString('base64');
const browser = await chromium.launch();
const icons = [
  ...[16, 32, 48, 128].map((size) => ({ size, path: `public/icons/${size}.png`, glyph: 0.82 })),
  ...[192, 512].map((size) => ({ size, path: `public-web/icons/${size}.png`, glyph: 0.82 })),
  // Android may crop a maskable icon to a circle, so the letter stays inside the safe zone.
  { size: 512, path: 'public-web/icons/maskable-512.png', glyph: 0.56 },
];
for (const { size, path, glyph } of icons) {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  await page.setContent(`<style>
    @font-face { font-family: Icon; src: url(data:font/woff2;base64,${font}); font-weight: 600; }
    html, body { margin: 0; height: 100%; }
    body { background: #b0122a; color: #fff; display: grid; place-items: center; overflow: hidden;
           font: 600 ${Math.round(size * glyph)}px/1 Icon; }
    span { transform: translateY(-3%); }
  </style><span>প</span>`);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path });
  await page.close();
}
await browser.close();
