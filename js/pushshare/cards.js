/**
 * cards.js — the push and share foundation's canvas rasterizer, ported from
 * @pathomnemonic/push-share-client (client/src/cards.ts) to this app's plain JS.
 * Same API and behavior as the fleet package: every fleet share card (Roundsy podium,
 * Dx and Language Dash result cards, Cathology verse cards, Improv trip summaries)
 * renders on device to a PNG blob. There is no server side image generation anywhere
 * in the fleet, so sharing a card costs nothing to run.
 *
 * A card spec: {
 *   width, height,
 *   background: '#rgb' or [gradient stops top to bottom],
 *   paddingX?: number (default 48), firstLineY?: number (default 96),
 *   lines: [{ text, font (CSS font string), color, align?, gapBefore? }],
 *   draw?: (ctx, width, height) => void,   // escape hatch, runs after the background
 *   scale?: number (default 2)
 * }
 */

/**
 * @param {object} spec
 * @returns {Promise<Blob>} a PNG of the card
 */
export function renderCardPng(spec) {
  var scale = spec.scale != null ? spec.scale : 2;
  var canvas = document.createElement('canvas');
  canvas.width = spec.width * scale;
  canvas.height = spec.height * scale;
  var ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('canvas 2d context is unavailable in this environment');
  }
  ctx.scale(scale, scale);

  if (Array.isArray(spec.background)) {
    var gradient = ctx.createLinearGradient(0, 0, 0, spec.height);
    var stops = spec.background;
    stops.forEach(function (color, index) {
      gradient.addColorStop(
        stops.length === 1 ? 0 : index / (stops.length - 1),
        color
      );
    });
    ctx.fillStyle = gradient;
  } else {
    ctx.fillStyle = spec.background;
  }
  ctx.fillRect(0, 0, spec.width, spec.height);

  if (spec.draw) spec.draw(ctx, spec.width, spec.height);

  var paddingX = spec.paddingX != null ? spec.paddingX : 48;
  var y = spec.firstLineY != null ? spec.firstLineY : 96;
  for (var i = 0; i < spec.lines.length; i++) {
    var line = spec.lines[i];
    y += line.gapBefore || 0;
    ctx.font = line.font;
    ctx.fillStyle = line.color;
    ctx.textAlign = line.align || 'left';
    var x = line.align === 'center'
      ? spec.width / 2
      : line.align === 'right'
        ? spec.width - paddingX
        : paddingX;
    ctx.fillText(line.text, x, y);
    var metrics = ctx.measureText(line.text);
    var lineHeight = (metrics.actualBoundingBoxAscent || 0) +
      (metrics.actualBoundingBoxDescent || 0);
    y += Math.max(lineHeight, 1) + 18;
  }

  return new Promise(function (resolve, reject) {
    canvas.toBlob(function (blob) {
      if (blob) resolve(blob);
      else reject(new Error('canvas produced no image'));
    }, 'image/png');
  });
}
