// HTML email bodies written or pasted in the hub. Jose's own content, but mail servers
// (Hostinger's SafeHTML filter included) refuse active content, so it is stripped here
// on both the client and the server before a send or a draft save.

const MAX_HTML = 1024 * 1024;

/** Removes scripts, frames, forms, event handlers and javascript: links. Keeps tables, inline styles and <style>. */
export function cleanHtml(input: string): string {
  let h = String(input ?? "").slice(0, MAX_HTML);
  // Clipboard HTML from browsers wraps the copied part in fragment markers.
  h = h.replace(/<!--\s*(Start|End)Fragment\s*-->/gi, "");
  h = h.replace(/<(script|iframe|object|embed|applet|frameset|noscript|textarea|select)\b[\s\S]*?<\/\1\s*>/gi, "");
  h = h.replace(/<\/?(script|iframe|object|embed|frame|frameset|applet|form|input|button|textarea|select|base|noscript)\b[^>]*>/gi, "");
  h = h.replace(/<meta\b[^>]*http-equiv[^>]*>/gi, "");
  h = h.replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  h = h.replace(/(href|src|action)\s*=\s*(["']?)\s*(javascript|vbscript|data:text\/html)[^"'\s>]*\2/gi, '$1="#"');
  return h.trim();
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Plain text as simple HTML paragraphs, for starting the HTML editor from what was typed. */
export function textToHtml(text: string): string {
  return text
    .trim()
    .split(/\n{2,}/)
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
    .join("\n");
}

/** A quoted reply or forward block in HTML, from the plain-text quote the composer builds. */
export function quoteToHtml(quote: string): string {
  const t = quote.trim();
  if (!t) return "";
  return `<br><div style="border-left:2px solid #ccc;padding-left:10px;color:#555;white-space:pre-wrap;font-family:inherit">${escapeHtml(t)}</div>`;
}

/** True when pasted plain text is HTML source rather than prose. */
export function looksLikeHtmlSource(s: string): boolean {
  const t = s.trim().slice(0, 400).toLowerCase();
  return /^(<!doctype html|<html|<body|<table|<div|<p[\s>]|<center|<style)/.test(t) && /<\/[a-z]+>/.test(s);
}
