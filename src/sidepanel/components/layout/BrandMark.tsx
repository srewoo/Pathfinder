/**
 * The Route P mark: the letter drawn as one route, the amber node where every
 * test starts. Same drawing as the extension icon (public/icons/icon-small.svg)
 * minus the tile, so the panel header and Chrome's title bar show one mark.
 *
 * Colours come from the theme tokens, so it follows light and dark mode. It is
 * decorative: the wordmark beside it already names the product.
 */
export function BrandMark({ size = 18 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="40 20 176 232"
      aria-hidden="true"
      focusable="false"
      className="flex-shrink-0"
    >
      <path
        className="fill-text-primary"
        d="M68 28 H108 V206 H68 Z M108 28 H136 A66 66 0 0 1 136 160 H108 V120 H136 A26 26 0 0 0 136 68 H108 Z"
      />
      <circle className="fill-primary" cx="88" cy="210" r="34" />
    </svg>
  );
}
