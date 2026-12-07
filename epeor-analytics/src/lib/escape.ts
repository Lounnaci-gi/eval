/**
 * Échappement HTML défensif pour interpolation dans un template literal
 * destiné à être injecté via `document.write` (ex: fenêtre d'impression).
 *
 * Échappe les caractères pouvant casser le contexte HTML ou injecter du JS :
 *  - & → &amp;
 *  - < → &lt;
 *  - > → &gt;
 *  - " → &quot;
 *  - ' → &#x27;
 *  - / → &#x2F;
 *
 * Ne JAMAIS bypasser cette fonction pour des valeurs issues de l'utilisateur
 * (data API, params, champs d'admin). Pour les littéraux statiques du code,
 * l'échappement est inoffensif.
 */
export function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;')
    .replace(/\//g, '&#x2F;');
}

const PRINT_AMOUNT_CSS = `
  .amount-cell, .amount-val, .total-sum, .meta-value,
  .numeric, td[style*="text-align:right"], td[style*="text-align: right"] {
    white-space: nowrap;
  }
`;

export function writePrintHtml(printWindow: Window, html: string): void {
  const normalizedHtml = html.replace(/([0-9])\s+(DA|DZD)\b/g, '$1\u00A0$2');
  const htmlWithAmountStyle = normalizedHtml.includes('</head>')
    ? normalizedHtml.replace('</head>', `<style>${PRINT_AMOUNT_CSS}</style></head>`)
    : `<style>${PRINT_AMOUNT_CSS}</style>${normalizedHtml}`;

  printWindow.document.write(htmlWithAmountStyle);
  printWindow.document.close();
}

export function printHtmlInIframe(html: string): void {
  if (typeof document === 'undefined') return;

  const normalizedHtml = html.replace(/([0-9])\s+(DA|DZD)\b/g, '$1\u00A0$2');
  const htmlWithAmountStyle = normalizedHtml.includes('</head>')
    ? normalizedHtml.replace('</head>', `<style>${PRINT_AMOUNT_CSS}</style></head>`)
    : `<style>${PRINT_AMOUNT_CSS}</style>${normalizedHtml}`;

  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.left = '-10000px';
  iframe.style.top = '0';
  iframe.style.width = '1px';
  iframe.style.height = '1px';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const iframeDocument = iframe.contentDocument;
  if (!iframeDocument) {
    iframe.remove();
    throw new Error("Impossible de preparer le document d'impression.");
  }

  iframeDocument.open();
  iframeDocument.write(htmlWithAmountStyle);
  iframeDocument.close();

  const printFrame = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      window.setTimeout(() => iframe.remove(), 1000);
    }
  };

  if (iframeDocument.readyState === 'complete') {
    window.setTimeout(printFrame, 800);
  } else {
    iframe.onload = printFrame;
  }
}
