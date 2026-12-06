function escapeXml(text: string): string {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeHexColor(raw: string): string {
  return /^#[0-9a-fA-F]{6}$/.test(raw) ? raw : '#64748b';
}

export function renderStatusBadgeSvg(label: string, value: string, colorHex: string): string {
  const safeLabel = label.trim() || 'status';
  const safeValue = value.trim() || 'unknown';
  const color = sanitizeHexColor(colorHex);

  const leftWidth = Math.round(Math.max(44, safeLabel.length * 6.5 + 14));
  const rightWidth = Math.round(Math.max(46, safeValue.length * 6.5 + 14));
  const totalWidth = leftWidth + rightWidth;

  const escLabel = escapeXml(safeLabel);
  const escValue = escapeXml(safeValue);
  const leftCenter = (leftWidth / 2).toFixed(1);
  const rightCenter = (leftWidth + rightWidth / 2).toFixed(1);

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="20" role="img" aria-label="${escLabel}: ${escValue}">`,
    `<title>${escLabel}: ${escValue}</title>`,
    `<clipPath id="r"><rect width="${totalWidth}" height="20" rx="4" fill="#fff"/></clipPath>`,
    `<g clip-path="url(#r)">`,
    `<rect width="${leftWidth}" height="20" fill="#1e293b"/>`,
    `<rect x="${leftWidth}" width="${rightWidth}" height="20" fill="${color}"/>`,
    `</g>`,
    `<g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">`,
    `<text x="${leftCenter}" y="14">${escLabel}</text>`,
    `<text x="${rightCenter}" y="14" font-weight="600">${escValue}</text>`,
    `</g>`,
    `</svg>`,
  ].join('');
}
