import { openMailExternalUrl } from '../widgets/mailStore';

function buildSafeHtmlDoc(html: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    :root { color-scheme: light; }
    body { margin: 0; padding: 14px 16px; font-family: "Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", sans-serif; font-size: 13.5px; line-height: 1.65; color: #1f2937; overflow-wrap: anywhere; background: #fff; }
    img { max-width: 100%; height: auto; }
    pre { white-space: pre-wrap; overflow-wrap: anywhere; }
    a { color: #2563eb; }
    blockquote { margin: 8px 0; padding-left: 12px; border-left: 3px solid #cbd5e1; color: #475569; }
  </style></head><body>${html}</body></html>`;
}

// React 19 cleans up this ref when switching messages or leaving HTML mode.
function attachReader(frame: HTMLIFrameElement | null) {
  if (!frame) return;
  frame.style.visibility = 'hidden';
  let pending = 0;
  let current: Document | null = null;
  let observer: ResizeObserver | undefined;

  const openLink = (event: MouseEvent) => {
    const href = (event.target as Element | null)?.closest('a[href]')?.getAttribute('href');
    if (href) {
      event.preventDefault();
      void openMailExternalUrl(href);
    }
  };

  const connect = () => {
    const doc = frame.contentDocument;
    // about:blank is replaced asynchronously. Waiting for load would also
    // wait for every remote image and tracking pixel.
    if (!doc || doc.URL !== 'about:srcdoc' || !doc.body) return false;
    if (current === doc) return true;
    observer?.disconnect();
    current?.removeEventListener('click', openLink);
    current = doc;
    doc.addEventListener('click', openLink);

    // Keep percentage-height templates independent of the previous frame size.
    for (const element of [doc.documentElement, doc.body]) {
      element.style.setProperty('height', 'auto', 'important');
      element.style.setProperty('min-height', '0', 'important');
    }
    const measure = () => {
      if (frame.contentDocument !== doc) return;
      // Measure from a consistent viewport. A nested 100vh block plus padding
      // would otherwise make the observer grow the frame on every repaint.
      frame.style.height = '0px';
      const height = Math.max(doc.documentElement.offsetHeight, doc.body.scrollHeight);
      frame.style.height = height + 'px';
      frame.style.visibility = '';
    };
    observer = new ResizeObserver(measure);
    observer.observe(doc.documentElement);
    observer.observe(doc.body);
    measure();
    return true;
  };

  const deadline = performance.now() + 3000;
  const waitForBody = () => {
    if (connect()) return;
    if (performance.now() < deadline) pending = requestAnimationFrame(waitForBody);
    else frame.style.visibility = '';
  };
  waitForBody();
  frame.addEventListener('load', connect);
  return () => {
    cancelAnimationFrame(pending);
    frame.removeEventListener('load', connect);
    observer?.disconnect();
    current?.removeEventListener('click', openLink);
  };
}

export function MailHtmlFrame({ html }: { html: string }) {
  return (
    <iframe
      key={html}
      ref={attachReader}
      title="邮件正文"
      sandbox="allow-same-origin"
      className="mail-html-frame"
      srcDoc={buildSafeHtmlDoc(html)}
    />
  );
}
