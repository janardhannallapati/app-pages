// The guard for the public app-pages repo: only rendered legal pages and their stylesheet may be published.
// Written by the software factory (lifecycle/legal/site/check.mjs) and copied here on every publish; edit it there.
// No dependencies, so the repo's workflow runs it with the runner's own Node.
//
//   node check.mjs [dir]   exits 1 listing every problem, 0 with a count

import { readdirSync, readFileSync, lstatSync, existsSync, realpathSync } from 'node:fs';
import { join, relative, dirname, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const FIXED = new Set(['index.html', 'style.css', 'site.yaml', 'README.md', 'check.mjs', '.github/workflows/pages.yml', 'CNAME']);
const APP_PAGE = /^([a-z][a-z0-9-]*)\/(privacy|terms)\/index\.html$/;
const EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;

// Everything a legal page may contain: what markdown-it emits for prose, lists, tables and code, plus the page shell.
// Any other element or attribute fails, so nothing can load, run or redirect.
const ELEMENTS = {
  html: ['lang'], head: [], body: [], main: [], title: [], meta: ['charset', 'name', 'content'], link: ['rel', 'href'],
  h1: [], h2: [], h3: [], h4: [], h5: [], h6: [], p: ['class'], ul: ['class'], ol: ['start'], li: [], a: ['href'],
  strong: [], em: [], code: ['class'], pre: [], blockquote: ['class'], hr: [], br: [],
  table: [], thead: [], tbody: [], tr: [], th: [], td: [],
};
const CLASSES = { p: /^stamp$/, blockquote: /^summary$/, ul: /^apps$/, code: /^language-[a-z0-9-]+$/ };
// A tag is lower case, and every attribute is name="value", separated by whitespace, with no quote, < or > inside.
const START_TAG = /^<([a-z][a-z0-9]*)((?:\s+[a-z][a-z-]*="[^"<>]*")*)\s*>/;
const END_TAG = /^<\/([a-z][a-z0-9]*)>/;
const ATTRIBUTE = /\s+([a-z][a-z-]*)="([^"<>]*)"/g;

function walk(root) {
  const files = [];
  const links = [];
  const visit = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      const rel = relative(root, p).split('\\').join('/');
      if (rel === '.git') continue;
      const st = lstatSync(p);
      if (st.isSymbolicLink()) links.push(rel);
      else if (st.isDirectory()) visit(p);
      else files.push(rel);
    }
  };
  visit(root);
  return { files: files.sort(), links: links.sort() };
}

function checkHref(root, file, href, problems) {
  if (/[\s\x00-\x1f\x7f]/.test(href)) {
    problems.push(`${file}: link has a space or control character: ${JSON.stringify(href)}`);
    return;
  }
  if (href.startsWith('mailto:')) {
    if (!EMAIL.test(href.slice('mailto:'.length))) problems.push(`${file}: mailto is not one email address: ${href}`);
    return;
  }
  if (/^https?:\/\/[^\s]+$/.test(href) || /^#[\w-]*$/.test(href)) return;
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.includes('&') || href.includes('\\')) {
    problems.push(`${file}: link must be http, https, mailto or a plain relative path: ${href}`);
    return;
  }
  let target = posix.normalize(posix.join(posix.dirname(file), href.split('#')[0]));
  if (href.endsWith('/') || target === '.') target = posix.join(target, 'index.html');
  if (target.startsWith('..') || !existsSync(join(root, target))) problems.push(`${file}: broken link: ${href}`);
}

function checkAttributes(root, file, name, attrs, problems) {
  const bad = (why) => problems.push(`${file}: <${name}> ${why}`);
  if (name === 'meta') {
    const keys = Object.keys(attrs).sort().join(',');
    const ok = (keys === 'charset' && attrs.charset === 'utf-8')
      || (keys === 'content,name' && ['viewport', 'app-name'].includes(attrs.name));
    if (!ok) bad('may only be the charset, the viewport or the app name');
  } else if (name === 'link') {
    const ok = (attrs.rel === 'stylesheet' && /^(\.\.\/)*style\.css$/.test(attrs.href ?? ''))
      || (attrs.rel === 'canonical' && /^https:\/\/[^\s]+$/.test(attrs.href ?? ''));
    if (!ok) bad('may only be the canonical address or style.css');
  } else if (name === 'a') {
    if (attrs.href === undefined) bad('needs an href');
    else checkHref(root, file, attrs.href, problems);
  } else if (attrs.class !== undefined && !CLASSES[name]?.test(attrs.class)) {
    bad(`class="${attrs.class}" is not allowed`);
  }
  if (name === 'ol' && attrs.start !== undefined && !/^\d+$/.test(attrs.start)) bad('start must be a number');
  if (name === 'html' && attrs.lang !== undefined && !/^[a-z]{2}(-[A-Z]{2})?$/.test(attrs.lang)) bad('lang is not a language');
}

function checkTags(root, file, html, problems) {
  let i = html.startsWith('<!doctype html>') ? '<!doctype html>'.length : 0;
  for (;;) {
    const at = html.indexOf('<', i);
    if (at === -1) return;
    const rest = html.slice(at);
    const end = END_TAG.exec(rest);
    const start = end ? null : START_TAG.exec(rest);
    const m = end ?? start;
    if (!m) {
      problems.push(`${file}: a "<" that isn't an allowed tag: ${JSON.stringify(rest.slice(0, 40))}`);
      return;
    }
    const name = m[1];
    if (!Object.hasOwn(ELEMENTS, name)) {
      problems.push(`${file}: <${name}> is not allowed`);
    } else if (start) {
      const attrs = Object.create(null);
      for (const [, key, value] of start[2].matchAll(ATTRIBUTE)) {
        if (!ELEMENTS[name].includes(key)) problems.push(`${file}: <${name}> may not have ${key}=`);
        else if (key in attrs) problems.push(`${file}: <${name}> has ${key}= twice`);
        attrs[key] = value;
      }
      checkAttributes(root, file, name, attrs, problems);
    }
    i = at + m[0].length;
  }
}

function checkHtml(root, file, problems) {
  const html = readFileSync(join(root, file), 'utf8');
  if (html.includes('{{') || html.includes('}}')) problems.push(`${file}: placeholder braces left in the page`);
  if (/\bTODO\b/i.test(html)) problems.push(`${file}: says TODO`);
  checkTags(root, file, html, problems);
  const main = /<main>([\s\S]*)<\/main>/.exec(html);
  if (!main || main[1].replace(/<[^>]*>/g, '').trim() === '') problems.push(`${file}: the page has no content`);
  if (APP_PAGE.test(file)) {
    const stamp = /<p class="stamp">([^<]*)<\/p>/.exec(html);
    if (!stamp || !/\bVersion\b/.test(stamp[1]) || !/\bEffective\b/.test(stamp[1])) {
      problems.push(`${file}: no version and effective-date line`);
    }
  }
}

function checkOther(root, file, problems) {
  const text = readFileSync(join(root, file), 'utf8');
  if (file === 'style.css' && /@import|@font-face|url\s*\(|image-set\s*\(|image\s*\(|src\s*\(|expression\s*\(|\\/i.test(text)) {
    problems.push('style.css: may not load anything (@import, @font-face, url(), image-set(), image(), src(), expression() or a \\ escape)');
  }
  if (file === 'CNAME') {
    const site = existsSync(join(root, 'site.yaml')) ? readFileSync(join(root, 'site.yaml'), 'utf8') : '';
    const host = (/^base_url:\s*["']?https:\/\/([^/\s"']+)\//m.exec(site) || [])[1];
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+\n?$/.test(text) || text.trim() !== host) {
      problems.push(`CNAME: must be the one host name in site.yaml's base_url (${host ?? 'none'})`);
    }
  }
}

export function checkSite(root) {
  const problems = [];
  const { files, links } = walk(root);
  for (const link of links) problems.push(`${link}: is a symlink; the site may hold only regular files`);
  const apps = new Map();
  for (const file of files) {
    const page = APP_PAGE.exec(file);
    if (page) apps.set(page[1], [...(apps.get(page[1]) ?? []), page[2]]);
    else if (!FIXED.has(file)) problems.push(`${file}: not allowed in the public site (only pages, style.css and the site's own files)`);
  }
  for (const [app, pages] of apps) {
    for (const want of ['privacy', 'terms']) if (!pages.includes(want)) problems.push(`${app}: has no ${want} page`);
  }
  for (const file of files) {
    if (file.endsWith('.html') && (FIXED.has(file) || APP_PAGE.test(file))) checkHtml(root, file, problems);
    else if (FIXED.has(file)) checkOther(root, file, problems);
  }
  return problems;
}

const isMain = process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const root = process.argv[2] ?? dirname(fileURLToPath(import.meta.url));
  const problems = checkSite(root);
  if (problems.length) {
    process.stderr.write(`app-pages check failed:\n  ${problems.join('\n  ')}\n`);
    process.exit(1);
  }
  process.stdout.write(`app-pages check: checked ${walk(root).files.length} files, no problems\n`);
}
