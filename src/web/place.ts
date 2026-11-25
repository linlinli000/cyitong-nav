/** 浮层定位：夹进视口，放不下翻面 */
export function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

/** 锚点下方居中；下方不够且上方够则翻到上方，两侧都不够时取空间大的一侧 */
export function placeBelow(
  anchor: DOMRect,
  width: number,
  height: number,
  gap = 6,
  pad = 8,
): { left: number; top: number; side: 'bottom' | 'top' } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const below = anchor.bottom + gap + height <= vh - pad;
  const above = anchor.top - gap - height >= pad;
  const side: 'bottom' | 'top' =
    below ? 'bottom' : above ? 'top' : anchor.top > vh - anchor.bottom ? 'top' : 'bottom';
  const top = clamp(
    side === 'bottom' ? anchor.bottom + gap : anchor.top - gap - height,
    pad,
    Math.max(pad, vh - pad - height),
  );
  const left = clamp(
    anchor.left + anchor.width / 2 - width / 2,
    pad,
    Math.max(pad, vw - pad - width),
  );
  return { left, top, side };
}

/** 锚点右侧贴边（侧栏收起态的浮出）：垂直顶对齐或居中，不做上下翻转 */
export function placeRight(
  anchor: DOMRect,
  width: number,
  height: number,
  centerVertical = false,
  gap = 8,
  pad = 8,
): { left: number; top: number } {
  const left = clamp(anchor.right + gap, pad, window.innerWidth - width - pad);
  const top = clamp(
    centerVertical ? anchor.top + anchor.height / 2 - height / 2 : anchor.top,
    pad,
    window.innerHeight - height - pad,
  );
  return { left, top };
}
