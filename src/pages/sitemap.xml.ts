import type { APIRoute } from 'astro';
import { SITE } from '../lib/content';

const pages = ['/', '/about/', '/whats-on/', '/gallery/', '/artists/', '/get-involved/', '/contact/', '/musicians-payments/'];
export const GET: APIRoute = () => {
  const today = new Date().toISOString().slice(0, 10);
  const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages
    .map((p) => `  <url><loc>${SITE}${p}</loc><lastmod>${today}</lastmod></url>`)
    .join('\n')}\n</urlset>\n`;
  return new Response(body, { headers: { 'Content-Type': 'application/xml' } });
};
