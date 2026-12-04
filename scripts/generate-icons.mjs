/**
 * Generates PNG icons at 16, 32, 48, and 128px from public/icons/icon.svg.
 *
 * 16 and 32 px come from public/icons/icon-small.svg when it exists: a
 * small-size cut with a heavier stroke and a larger amber node, because the
 * detail that identifies the mark (the start node) shrinks to a speck when the
 * full-size drawing is scaled down that far.
 * Run automatically via the `prebuild:chrome` and `prebuild:zip` hooks,
 * or manually via `npm run icons`.
 */

import sharp from 'sharp';
import { readFileSync, existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');
const svgPath = resolve(root, 'public', 'icons', 'icon.svg');
const smallSvgPath = resolve(root, 'public', 'icons', 'icon-small.svg');
const SMALL_SIZES = new Set([16, 32]);
const iconsDir = resolve(root, 'public', 'icons');

const SIZES = [16, 32, 48, 128];

if (!existsSync(svgPath)) {
  console.error(`SVG source not found: ${svgPath}`);
  process.exit(1);
}

const svg = readFileSync(svgPath);
const smallSvg = existsSync(smallSvgPath) ? readFileSync(smallSvgPath) : svg;

await Promise.all(
  SIZES.map(async (size) => {
    const dest = resolve(iconsDir, `icon${size}.png`);
    // Rasterise at high density, then downsample, so curves stay smooth at 16 px.
    await sharp(SMALL_SIZES.has(size) ? smallSvg : svg, { density: 384 })
      .resize(size, size)
      .png({ compressionLevel: 9 })
      .toFile(dest);
    console.log(`  ✓ icon${size}.png (${size}×${size})`);
  })
);

console.log('\nAll icons generated in public/icons/');
