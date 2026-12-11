#!/usr/bin/env node
// Builds the project website (GitHub Pages) from the repository's own Markdown: README, ai-docs/, CONTRIBUTING and friends.
//
//   node scripts/build-site.mjs                 -> site-dist/
//   SITE_URL=https://owner.github.io/repo/ SITE_REPO_URL=https://github.com/owner/repo node scripts/build-site.mjs
//
// Rules this script enforces (it exits 1 when one is broken, so CI catches it before a deploy):
//   * every internal link, every #anchor and every picture, video, sound and stylesheet a page names resolves;
//   * no page loads anything from a third-party host (no scripts, fonts, images, analytics), and the only script is the
//     site's own site/site.js, which stores nothing;
//   * titles stay under 60 characters and every page has a description.
// Only dependency: `marked` (pinned in package.json). Fonts are the OFL fonts the app already bundles (@fontsource).
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, copyFileSync, statSync, readdirSync } from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Marked } from "marked";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = resolve(ROOT, process.argv.includes("--out") ? process.argv[process.argv.indexOf("--out") + 1] : "site-dist");
const SITE_URL = (process.env.SITE_URL || "http://localhost:4173/").replace(/\/?$/, "/");
const REPO = (process.env.SITE_REPO_URL || "https://github.com/your-account/hexis").replace(/\/$/, "");
const BRANCH = "main";
const REPO_SLUG = REPO.split("/").slice(-2).join("/"); // owner/name, baked into install.sh
const SITE_BASE = SITE_URL.replace(/\/$/, "");        // no trailing slash, baked into install.sh
const KEY_FPR = (process.env.HEXIS_KEY_FPR || "").trim(); // set by pages.yml when the signed repositories are published
const APK_CERT = (process.env.ANDROID_CERT_SHA256 || "").trim().toLowerCase().replace(/:/g, ""); // the public fingerprint of the Android release key (repository variable)
if (APK_CERT && !/^[0-9a-f]{64}$/.test(APK_CERT)) throw new Error("ANDROID_CERT_SHA256 must be 64 hexadecimal digits");
const INSTALL_CMD = `curl -fsS ${SITE_BASE}/install.sh | sh`;
// The newest published release (pages.yml passes its tag); a local build uses the VERSION file.
const VERSION = (process.env.HEXIS_STABLE_TAG || "").trim().replace(/^v/, "") || readFileSync(join(ROOT, "VERSION"), "utf8").trim();
if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(VERSION)) throw new Error(`not a version: ${VERSION}`);
const asset = (name) => `${REPO}/releases/download/v${VERSION}/${name}`;
const APK_NAME = `hexis-${VERSION}-android-arm64.apk`;
const APK_URL = asset(APK_NAME);
const errors = [];
const warn = (m) => console.warn("warning:", m);
const fail = (m) => errors.push(m);

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const unesc = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
const read = (p) => readFileSync(join(ROOT, p), "utf8");
// scripts/install.sh with this project's repository and site address filled in; the same text is served and shown.
const installScript = read("scripts/install.sh").replaceAll("@REPO@", REPO_SLUG).replaceAll("@SITE@", SITE_BASE);
if (/@(REPO|SITE)@/.test(installScript)) fail("scripts/install.sh still contains an unreplaced @REPO@ or @SITE@");

// ---------------------------------------------------------------------------------------------------- the page list
// slug "" is the home page. `src` is a repo file rendered as Markdown; `kind` marks the hand-written pages.
const PAGES = [
  { slug: "", kind: "home", title: "Hexis", nav: "Home", group: "start",
    desc: "A post-quantum password manager and 2FA vault for Linux and Android that syncs to your own S3, WebDAV or folder. No account, no server of ours." },
  { slug: "overview", src: "README.md", title: "Overview", group: "start", readme: true,
    desc: "What Hexis is, how to install it, screenshots, and how its security works." },
  { slug: "download", kind: "download", title: "Download", group: "start",
    desc: "One command installs Hexis on any Linux, and the Android APK is here too. Package repositories, files and checksums." },
  { slug: "download/apk", kind: "apk", title: "Android APK", group: "start", hidden: true,
    desc: "Downloads the newest signed Hexis APK for Android." },
  { slug: "download/install-script", kind: "installscript", title: "The installer script", group: "start",
    desc: "The exact text of install.sh, the one-line Linux installer, so you can read it before you run it." },
  { slug: "docs/architecture", src: "ai-docs/ARCHITECTURE.md", title: "Architecture", group: "docs",
    desc: "Threat model, trust boundaries, the lock state machine, the module map and the decision log." },
  { slug: "docs/crypto-spec", src: "ai-docs/CRYPTO_SPEC.md", title: "Crypto specification", group: "docs",
    desc: "Primitives, key hierarchy, envelope and keyring wire formats, and the test vectors behind them." },
  { slug: "docs/storage-and-sync", src: "ai-docs/STORAGE_AND_SYNC.md", title: "Storage and sync", group: "docs",
    desc: "The SQLite schema, version history, trash, the S3 backup protocol, sync triggers, the encrypted drive and the importer." },
  { slug: "docs/ipc-contract", src: "ai-docs/IPC_CONTRACT.md", title: "IPC contract", group: "docs",
    desc: "Every command the interface can call, with its inputs, outputs and error codes." },
  { slug: "docs/ui-design-system", src: "ai-docs/UI_DESIGN_SYSTEM.md", title: "Design system", group: "docs",
    desc: "The app's Strongroom design language: colour, type, layouts, motion and accessibility rules." },
  { slug: "docs/build-targets", src: "ai-docs/BUILD_TARGETS.md", title: "Build targets", group: "docs",
    desc: "System packages, Linux bundles, the Android toolchain, the mock S3 server and the exit-flush behaviour." },
  { slug: "docs/feature-queue", src: "ai-docs/FEATURE_QUEUE.md", title: "Feature queue", group: "docs",
    desc: "The queued feature specifications (sync, gate, disguise, drive, importer) and how each was built." },
  { slug: "docs/state", src: "ai-docs/CHANGELOG_AND_STATE.md", title: "Project state", group: "docs",
    desc: "Where the project is right now, what is verified, and the honest list of what is not." },
  { slug: "docs/e2e-tests", src: "e2e/README.md", title: "End-to-end tests", group: "docs",
    desc: "How the real-core end-to-end suites work and how to run them." },
  { slug: "project/contributing", src: "CONTRIBUTING.md", title: "Contributing", group: "project",
    desc: "How to set up, the rules every change follows, and what a good pull request looks like." },
  { slug: "project/security", src: "SECURITY.md", title: "Security policy", group: "project",
    desc: "How to report a vulnerability, what is in scope, and how to verify a download." },
  { slug: "project/privacy", src: "PRIVACY.md", title: "Privacy", group: "project",
    desc: "Hexis collects nothing: what the app, its network use and this website do and do not do." },
  { slug: "project/changelog", src: "CHANGELOG.md", title: "Changelog", group: "project",
    desc: "Notable changes by version." },
  { slug: "project/conduct", src: "CODE_OF_CONDUCT.md", title: "Code of conduct", group: "project",
    desc: "How we keep the project calm, honest and respectful." },
  { slug: "project/license", src: "LICENSE", title: "MIT licence", group: "project", plain: true,
    desc: "The MIT licence the project is released under." },
];
const GROUPS = { start: "Start", docs: "Documentation", project: "Project" };
const bySlug = new Map(PAGES.map((p) => [p.slug, p]));
const bySrc = new Map(PAGES.filter((p) => p.src).map((p) => [p.src, p]));
const pageHref = (p) => (p.slug === "" ? "" : `${p.slug}/`);

// ---------------------------------------------------------------------------------------------------- markdown
const githubSlug = (text) => text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");
const links = []; // {from, target, frag}
const idsOf = new Map(); // slug -> Set of heading ids
// Repository pictures a page may show, and where the site serves each.
const PICTURES = [[/^assets\/media\/([\w.-]+)$/, (m) => `assets/media/${m[1]}`], [/^assets\/app-icon\.png$/, () => "assets/app-icon.png"]];

function renderMarkdown(page) {
  const src = page.src;
  const ids = new Set(); const seen = new Map(); const toc = [];
  idsOf.set(page.slug, ids);
  const resolveHref = (href) => {
    if (/^(https?:)\/\//i.test(href)) return { href, external: true };
    if (/^mailto:/i.test(href)) return { href };
    if (/^[a-z][a-z0-9+.-]*:/i.test(href)) { fail(`${src}: unsupported link scheme in ${href}`); return { href: "#" }; }
    const [rawPath, frag] = href.split("#");
    if (rawPath === "") { links.push({ from: page.slug, target: page.slug, frag }); return { href: `#${frag}` }; }
    const dir = posix.dirname(src);
    const joined = posix.normalize(posix.join(dir, decodeURIComponent(rawPath))).replace(/\/$/, "");
    const target = bySrc.get(joined);
    if (target) {
      links.push({ from: page.slug, target: target.slug, frag });
      return { href: relative(page.slug, target.slug) + (frag ? `#${frag}` : ""), internal: true };
    }
    if (joined.startsWith("../")) return { href: `${REPO}/${joined.replace(/^(\.\.\/)+/, "")}`, external: true };
    const abs = join(ROOT, joined);
    if (existsSync(abs)) {
      const kind = statSync(abs).isDirectory() ? "tree" : "blob";
      return { href: `${REPO}/${kind}/${BRANCH}/${joined}${frag ? `#${frag}` : ""}`, external: true };
    }
    fail(`${src}: link target not found: ${href}`);
    return { href: "#" };
  };
  /** A picture's address on the site, or null when it is on another host (badges): those are left out. */
  const picture = (path) => {
    if (/^https?:\/\//i.test(path)) return null;
    for (const [pattern, to] of PICTURES) { const m = pattern.exec(path); if (m) return relative(page.slug, "") + to(m); }
    fail(`${src}: the site does not publish this picture: ${path}`);
    return null;
  };
  /** The README's own HTML: pictures and links are rewritten like Markdown ones, badges are dropped. */
  const ownHtml = (text) => text
    .replace(/<img\b[^>]*?\bsrc="([^"]*)"[^>]*>/g, (tag, path) => { const to = picture(path); return to ? tag.replace(`src="${path}"`, `src="${esc(to)}" loading="lazy"`) : ""; })
    .replace(/<a\b[^>]*>\s*<\/a>/g, "")
    .replace(/(<a\b[^>]*?\bhref=")([^"]*)"/g, (all, open, href) => `${open}${esc(resolveHref(href).href)}"`);
  const marked = new Marked({
    gfm: true,
    renderer: {
      heading({ tokens, depth }) {
        const inner = this.parser.parseInline(tokens);
        const base = githubSlug(unesc(inner.replace(/<[^>]+>/g, "")));
        const n = seen.get(base) ?? 0; seen.set(base, n + 1);
        const id = n === 0 ? base : `${base}-${n}`;
        ids.add(id);
        if (depth === 2) toc.push({ id, text: unesc(inner.replace(/<[^>]+>/g, "")) });
        return `<h${depth} id="${esc(id)}">${inner}</h${depth}>\n`;
      },
      link({ href, title, tokens }) {
        const r = resolveHref(href);
        const rel = r.external ? ' rel="noopener noreferrer"' : "";
        return `<a href="${esc(r.href)}"${title ? ` title="${esc(title)}"` : ""}${rel}>${this.parser.parseInline(tokens)}</a>`;
      },
      // Only the README shows pictures; a badge or any other remote picture would be a third-party request.
      image({ href, text }) {
        const to = page.readme ? picture(href) : null;
        return to ? `<img src="${esc(to)}" alt="${esc(text)}" loading="lazy">` : "";
      },
      // In the README, HTML is the page's layout. Elsewhere it is shown as text, never interpreted (also keeps
      // `<version>`-style words visible).
      html({ text }) { return page.readme ? ownHtml(text) : esc(text); },
    },
  });
  let html = marked.parse(read(src));
  html = html.replace(/<table>/g, '<div class="table-wrap"><table>').replace(/<\/table>/g, "</table></div>");
  return { html, toc };
}

// ---------------------------------------------------------------------------------------------------- templates
const relative = (fromSlug, toSlug) => {
  const depth = fromSlug === "" ? 0 : fromSlug.split("/").length;
  const up = depth === 0 ? "./" : "../".repeat(depth);
  const to = toSlug === "" ? "" : `${toSlug}/`;
  return (up + to) || "./";
};
const rootOf = (slug) => relative(slug, "");

function sidebar(current) {
  const out = [];
  for (const [g, label] of Object.entries(GROUPS)) {
    out.push(`<h2 class="side-title">${label}</h2><ul>`);
    for (const p of PAGES.filter((x) => x.group === g && !x.hidden)) {
      const here = p.slug === current ? ' aria-current="page"' : "";
      out.push(`<li><a href="${relative(current, p.slug)}"${here}>${esc(p.nav || p.title)}</a></li>`);
    }
    out.push("</ul>");
  }
  return out.join("\n");
}

function shell(page, body, { toc = [], wide = false } = {}) {
  const root = rootOf(page.slug);
  const title = page.slug === "" ? "Hexis: your passwords, your cloud, nobody in between" : `${page.title} | Hexis`;
  const home = (anchor) => (page.slug === "" ? `#${anchor}` : `${root}#${anchor}`);
  if (title.length > 60) warn(`title longer than 60 characters: ${title}`);
  const url = SITE_URL + pageHref(page);
  const crumbs = page.slug === "" ? [] : [["Hexis", SITE_URL], ...(page.slug.includes("/") ? [[GROUPS[page.group], null]] : []), [page.title, url]];
  const ld = page.slug === ""
    ? { "@context": "https://schema.org", "@type": "SoftwareApplication", name: "Hexis", applicationCategory: "SecurityApplication",
        operatingSystem: "Linux, Android", description: page.desc, url: SITE_URL, offers: { "@type": "Offer", price: "0", priceCurrency: "USD" } }
    : { "@context": "https://schema.org", "@type": "TechArticle", headline: page.title, description: page.desc, url,
        isPartOf: { "@type": "WebSite", name: "Hexis", url: SITE_URL } };
  const breadcrumb = crumbs.length ? { "@context": "https://schema.org", "@type": "BreadcrumbList",
    itemListElement: crumbs.filter((c) => c[1]).map(([name, item], i) => ({ "@type": "ListItem", position: i + 1, name, item })) } : null;
  const tocHtml = toc.length > 3
    ? `<details class="toc"><summary>On this page</summary><ol>${toc.map((t) => `<li><a href="#${esc(t.id)}">${esc(t.text)}</a></li>`).join("")}</ol></details>` : "";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(page.desc)}">
<link rel="canonical" href="${esc(url)}">
<meta name="color-scheme" content="dark light">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Hexis">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(page.desc)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${SITE_BASE}/assets/social-preview.png">
<meta property="og:image:width" content="1280">
<meta property="og:image:height" content="640">
<meta property="og:image:alt" content="Hexis, a post-quantum password vault, showing a login and its one-time code">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="${SITE_BASE}/assets/social-preview.png">
<link rel="icon" href="${root}assets/logo.svg" type="image/svg+xml">
<link rel="icon" href="${root}assets/icon.png" type="image/png" sizes="128x128">
<link rel="apple-touch-icon" href="${root}assets/apple-touch-icon.png">
<link rel="stylesheet" href="${root}assets/site.css">
<script src="${root}assets/site.js" defer></script>
<script type="application/ld+json">${JSON.stringify(ld)}</script>${breadcrumb ? `\n<script type="application/ld+json">${JSON.stringify(breadcrumb)}</script>` : ""}
</head>
<body>
<a class="skip" href="#main">Skip to the content</a>
<header class="top">
  <a class="mark" href="${root}"><img src="${root}assets/logo.svg" alt="" width="28" height="28"><span>Hexis</span></a>
  <nav aria-label="Main">
    <a href="${home("demo")}">Demo</a>
    <a href="${home("features")}">Features</a>
    <a href="${relative(page.slug, "download")}">Download</a>
    <a href="${relative(page.slug, "docs/architecture")}">Docs</a>
    <a href="${REPO}" rel="noopener noreferrer">GitHub</a>
  </nav>
</header>
${wide ? `<main id="main" class="wide">${body}</main>` : `<div class="mobile-pages"><details><summary>Pages</summary><nav aria-label="All pages">${sidebar(page.slug)}</nav></details></div>
<div class="layout">
<aside class="side"><nav aria-label="Pages">${sidebar(page.slug)}</nav></aside>
<main id="main" class="doc">
${tocHtml}
<article class="prose">
${body}
</article>
</main>
</div>`}
<footer class="foot">
  <p>Hexis is MIT-licensed and has not been independently audited. This site sets no cookies and loads nothing from other hosts.</p>
  <nav aria-label="Project"><a href="${relative(page.slug, "overview")}">Overview</a><a href="${relative(page.slug, "project/privacy")}">Privacy</a><a href="${relative(page.slug, "project/security")}">Security policy</a><a href="${relative(page.slug, "project/contributing")}">Contribute</a><a href="${relative(page.slug, "project/license")}">Licence</a><a href="${REPO}/issues" rel="noopener noreferrer">Issues</a></nav>
</footer>
</body>
</html>
`;
}

// ---------------------------------------------------------------------------------------------------- hand-written pages
function homeBody() {
  const dl = relative("", "download"), arch = relative("", "docs/architecture"), crypto = relative("", "docs/crypto-spec");
  const state = relative("", "docs/state"), script = relative("", "download/install-script");
  const pic = (name, alt, width, height) => `<img src="assets/media/${name}" alt="${esc(alt)}" width="${width}" height="${height}" loading="lazy">`;
  const file = (name, kind, forWhom) => `<li><a href="${esc(asset(name))}" rel="noopener noreferrer"><b>${kind}</b><span>${forWhom}</span></a></li>`;
  const certificate = APK_CERT
    ? `<pre class="cmd fingerprint"><code>${APK_CERT}</code></pre>
      <p class="fine">Check a downloaded file with <code>apksigner verify --print-certs ${esc(APK_NAME)}</code>.</p>`
    : `<p>The certificate fingerprint is printed in <a href="${REPO}/releases/tag/v${esc(VERSION)}" rel="noopener noreferrer">the release notes</a>. Compare it with <code>apksigner verify --print-certs ${esc(APK_NAME)}</code>.</p>`;
  return `
<section class="hero">
  <h1>Your passwords, your cloud, nobody in between.</h1>
  <p class="lede">Hexis is a post-quantum password manager and 2FA vault for Linux and Android. It syncs straight to storage you own: S3, WebDAV or a folder. There is no account to create and no server of ours.</p>
  <p class="actions">
    <a class="btn primary" href="#install" data-platform="linux">Install on Linux</a>
    <a class="btn" href="${esc(APK_URL)}" rel="noopener noreferrer">Download Android APK</a>
    <a class="btn" href="${REPO}" rel="noopener noreferrer">View on GitHub</a>
  </p>
  <p class="fine">Version ${esc(VERSION)}, free under the MIT licence. Not yet independently audited.</p>
  <div class="stage">
    <video id="promo" muted loop playsinline controls preload="metadata" width="1280" height="720" poster="assets/media/hexis-promo-poster.jpg" aria-label="A 27 second tour of Hexis: unlocking the vault, copying a password and a one-time code, backing up to S3 and Nextcloud, and filling a login in the browser">
      <source src="assets/media/hexis-promo.webm" type="video/webm">
      <source src="assets/media/hexis-promo.mp4" type="video/mp4">
    </video>
    <button type="button" class="sound" id="promo-sound" hidden>Turn sound on</button>
  </div>
</section>

<section class="band" id="demo">
  <div class="band-head">
    <div>
      <h2>Try it right here</h2>
      <p>A pretend vault with made-up logins, running in this page. Nothing is saved or sent, and your clipboard is not touched.</p>
    </div>
    <button type="button" class="switch" id="sim-sound" role="switch" aria-checked="false" hidden><i aria-hidden="true"></i><span>Sound <b>off</b></span></button>
  </div>
  <noscript><p class="fine">This demo needs JavaScript. The video above shows the same steps.</p></noscript>
  <div class="sim" id="sim">
    <div class="device">
      <p class="pane-title">What you see on your device</p>
      <div class="screen-locked">
        <img src="assets/logo.svg" alt="" width="56" height="56">
        <p>Your vault is locked</p>
        <label>Master password <input type="password" value="not-a-real-password" readonly></label>
        <button type="button" class="btn primary" data-act="unlock" disabled>Unlock</button>
      </div>
      <div class="screen-open" hidden>
        <ul class="items">
          <li><button type="button" data-item="github" aria-pressed="true">GitHub<small>hexis-dev</small></button></li>
          <li><button type="button" data-item="bank" aria-pressed="false">Chase Bank<small>hexis.alden</small></button></li>
          <li><button type="button" data-item="aws" aria-pressed="false">AWS Console<small>hexis-admin</small></button></li>
        </ul>
        <div class="detail">
          <h3 data-f="title">GitHub</h3>
          <div class="row"><div><span class="label">Username</span><span class="value" data-f="user">hexis-dev</span></div></div>
          <div class="row">
            <div><span class="label">Password</span><span class="value" data-f="password">••••••••••••</span></div>
            <div class="buttons"><button type="button" class="btn small" data-act="reveal">Show</button><button type="button" class="btn small" data-act="copy-password" aria-label="Copy password">Copy</button></div>
          </div>
          <div class="row">
            <div><span class="label">One-time code</span><span class="otp" data-f="code">000 000</span></div>
            <div class="buttons"><span class="ring" data-f="ring" aria-hidden="true"><span data-f="left">30 s</span></span><button type="button" class="btn small" data-act="copy-code" aria-label="Copy one-time code">Copy</button></div>
          </div>
          <div class="syncbar">
            <span class="status" data-f="status" data-state="waiting">1 change waiting to upload</span>
            <button type="button" class="btn small primary" data-act="sync">Back up to S3</button>
            <button type="button" class="btn small" data-act="change">New password</button>
            <button type="button" class="btn small" data-act="lock">Lock</button>
          </div>
        </div>
      </div>
    </div>
    <div class="bucket">
      <p class="pane-title">What your storage sees</p>
      <ul class="objects" data-f="bucket" aria-label="Encrypted objects in the pretend bucket"></ul>
      <p class="fine">Your provider can see object names, sizes and times. It cannot read what is inside.</p>
    </div>
  </div>
  <p class="toast" data-f="toast" role="status"></p>
</section>

<section class="band install" id="install">
  <h2>Install it</h2>
  <div role="tablist" aria-label="Your system" hidden>
    <button type="button" role="tab" id="tab-linux" aria-controls="panel-linux" aria-selected="true">Linux</button>
    <button type="button" role="tab" id="tab-android" aria-controls="panel-android" aria-selected="false" tabindex="-1">Android</button>
  </div>
  <div class="platform" role="tabpanel" id="panel-linux" aria-labelledby="tab-linux">
    <h3 class="platform-name">Linux</h3>
    <div class="full">
      <h3>One command, any 64-bit distribution</h3>
      <pre class="cmd"><code>${esc(INSTALL_CMD)}</code></pre>
      <p class="fine">It finds your distribution, checks what it downloads and prints each command before running it. <a href="${script}">Read the script first</a>, or see <a href="${dl}#what-the-installer-does">what it does</a>.</p>
    </div>
    <div>
      <h3>Or take a package, version ${esc(VERSION)}</h3>
      <ul class="files">
        ${file(`Hexis_${VERSION}_amd64.deb`, ".deb", "Debian, Ubuntu, Mint")}
        ${file(`Hexis-${VERSION}-1.x86_64.rpm`, ".rpm", "Fedora, openSUSE")}
        ${file(`Hexis_${VERSION}_amd64.AppImage`, ".AppImage", "Runs without installing")}
        ${file(`hexis-${VERSION}-linux-x86_64.tar.gz`, ".tar.gz", "Plain archive")}
      </ul>
    </div>
    <div>
      <h3>Check the SHA-256 of a file you downloaded</h3>
      <pre class="cmd"><code>curl -fsSLO ${esc(asset("SHA256SUMS"))}
sha256sum -c SHA256SUMS --ignore-missing</code></pre>
      <p class="fine">Run it in the folder with your download. Every file you have must say <code>OK</code>.</p>
    </div>
  </div>
  <div class="platform" role="tabpanel" id="panel-android" aria-labelledby="tab-android">
    <h3 class="platform-name">Android</h3>
    <div>
      <h3>Android 9 or newer, 64-bit ARM</h3>
      <p style="margin:0 0 1rem"><a class="btn primary" href="${esc(APK_URL)}" rel="noopener noreferrer">Download the APK</a></p>
      <p>Open the file on your phone and allow the install when Android asks.</p>
    </div>
    <div>
      <h3>Signing certificate (SHA-256)</h3>
      ${certificate}
    </div>
    <div class="full">
      <h3>Or use a computer or Termux</h3>
      <pre class="cmd"><code>curl -fsS ${esc(SITE_BASE)}/install.sh | sh -s -- --apk
adb install ${esc(APK_NAME)}</code></pre>
      <p class="fine">The first line downloads the APK and checks it. The second installs it from a computer over USB.</p>
    </div>
  </div>
</section>

<section class="band" id="features">
  <h2>What you get</h2>
  <div class="bento">
    <article class="tile core">
      <h3>Post-quantum Rust core</h3>
      <p>Encryption, storage and sync are written in memory-safe Rust. The interface never sees a key. <a href="${crypto}">Read the specification.</a></p>
      <ol class="chain">
        <li>Argon2id<small>turns your master password into a key</small></li>
        <li>ML-KEM-1024 + X25519<small>wrap the vault key together, so a quantum computer alone is not enough</small></li>
        <li>XChaCha20-Poly1305<small>seals every item before it is saved or sent</small></li>
        <li>Your storage<small>only ever receives the sealed bytes</small></li>
      </ol>
    </article>
    <article class="tile mirrors">
      <h3>Several S3 and WebDAV mirrors</h3>
      <p>One master that your other devices sync from, and any number of mirrors: S3-compatible buckets, Nextcloud over WebDAV, or a folder on your computer.</p>
      ${pic("s3-multi-sync.png", "The Backup page: an S3 bucket marked as master, a Nextcloud folder and a USB drive, all up to date", 1600, 1000)}
    </article>
    <article class="tile">
      <h3>Passkeys and autofill</h3>
      <p>In Linux browsers through the Hexis extension, and on Android in apps and browsers (passkeys need Android 14). Nothing is filled until you say so.</p>
      ${pic("autofill-demo.gif", "A sign-in page is filled after the login is approved in Hexis", 960, 600)}
    </article>
    <article class="tile">
      <h3>Panic gate and app disguises</h3>
      <p>Put a maths exercise in front of the app, set a panic code that wipes it, and give it another name and icon. It is a privacy screen, not a second layer of encryption.</p>
      ${pic("disguise-gate.png", "The choice of app icons and names, beside the maths screen that hides the lock", 1600, 1000)}
    </article>
  </div>
</section>

<section class="band more">
  <h2>Also inside</h2>
  <dl>
    <div><dt>Works offline</dt><dd>Everything works with no network and no backup. Changes wait on the device until it is online again.</dd></div>
    <div><dt>Items and codes</dt><dd>Logins, cards, identities, SSH keys, notes and one-time codes, with folders, tags and favourites.</dd></div>
    <div><dt>Encrypted drive</dt><dd>Files up to 50 MB, sealed like everything else and attachable to items.</dd></div>
    <div><dt>History and trash</dt><dd>Every edit is kept as a version. Deleted items wait in a trash.</dd></div>
    <div><dt>Import and export</dt><dd>About 25 formats recognised by their content, with a preview before anything is saved.</dd></div>
    <div><dt>Password report</dt><dd>Weak and repeated passwords, found on your device.</dd></div>
    <div><dt>Several accounts</dt><dd>Separate vaults on one device, each with its own master password and backups.</dd></div>
    <div><dt>Keyboard first</dt><dd>About thirty shortcuts, from search to copy.</dd></div>
  </dl>
</section>

<section class="limits">
  <h2>Know the limits</h2>
  <p>Hexis has not been independently audited. Malware on an unlocked device and a weak master password are not covered. The sync code is tested against test servers, not yet against every storage provider. Keep a separate copy of anything you cannot lose.</p>
  <p><a href="${arch}">Read the threat model</a> or <a href="${state}">see what is verified and what is not</a>. The app's only requests besides your storage are a time check and website icons, and both can be switched off: <a href="${relative("", "project/privacy")}">privacy</a>.</p>
</section>
`;
}

function downloadBody() {
  const rel = `${REPO}/releases`;
  const script = relative("download", "download/install-script");
  const fpr = KEY_FPR ? KEY_FPR.replace(/(.{4})/g, "$1 ").trim() : "";
  const keyNote = KEY_FPR
    ? `<p>The package repositories are signed with the key <code>${esc(fpr)}</code>. Compare it with the fingerprint your package manager shows the first time it imports the key.</p>`
    : `<p>The signed package repositories (apt, rpm, pacman) appear with the first stable release. Until then the installer downloads the release files itself and checks each one against the release's <code>SHA256SUMS</code>.</p>`;
  const sh = (t) => `<pre class="cmd"><code>${esc(t)}</code></pre>`;
  return `
<article class="prose">
<h1>Download Hexis</h1>
<p>Hexis runs on Linux and Android. It has had no independent security review: keep a separate copy of anything you cannot lose. Windows, macOS and iOS are not targets; the code has never been built or tested there.</p>

<h2 id="linux-one-command">Linux: one command</h2>
<p>This works on any 64-bit Linux with glibc. It finds out which system it is on and does the right thing:</p>
${sh(INSTALL_CMD)}
<p>No <code>curl</code>? Use <code>wget</code>:</p>
${sh(`wget -qO- ${SITE_BASE}/install.sh | sh`)}
<p>Add options after <code>sh -s --</code>, for example <code>${esc(`curl -fsS ${SITE_BASE}/install.sh | sh -s -- --nightly`)}</code> for the newest build of <code>main</code>. <code>--check</code>, <code>--update</code> and <code>--uninstall</code> look after an install later (see <a href="#update-it">Update it</a> and <a href="#remove-it">Remove it</a>), <code>--help</code> lists them all, <code>--dry-run</code> shows what would happen and changes nothing, and <code>--detect</code> shows what it found out about your machine.</p>

<h2 id="what-the-installer-does">What the installer does on your system</h2>
<div class="table-wrap"><table>
<thead><tr><th>Your system</th><th>What happens</th></tr></thead>
<tbody>
<tr><td>Debian, Ubuntu, Linux Mint, Pop!_OS and other apt systems</td><td>Adds Hexis's signed apt repository and runs <code>apt-get install hexis</code>. Later updates arrive with <code>apt upgrade</code>.</td></tr>
<tr><td>Fedora, RHEL, Rocky, Alma and other dnf systems</td><td>Adds the signed rpm repository and runs <code>dnf install hexis</code>. Updates arrive with <code>dnf upgrade</code>.</td></tr>
<tr><td>openSUSE, SUSE</td><td>Adds the same signed rpm repository with <code>zypper</code> and installs <code>hexis</code>.</td></tr>
<tr><td>Arch, CachyOS, Manjaro, EndeavourOS and other pacman systems</td><td>Adds Hexis's signed pacman repository (and trusts its key locally) and runs <code>pacman -S hexis</code>. It fetches only that repository's database, so your other repositories are never refreshed halfway. Later updates arrive with <code>pacman -Syu</code>.</td></tr>
<tr><td>Anything else with glibc (Void, Gentoo, Solus and more)</td><td>Installs for your user only, under <code>~/.local</code>: the small tarball if WebKitGTK is already there, otherwise the self-contained AppImage.</td></tr>
<tr><td>Fedora Silverblue, SteamOS and other read-only systems; or no root access</td><td>The same user-only install. It never layers packages or touches the read-only system.</td></tr>
<tr><td>Android with Termux</td><td>Downloads the APK and checks it; you open it to install.</td></tr>
<tr><td>Alpine (musl), NixOS, 32-bit or ARM Linux</td><td>Stops and says why. There is no build for these yet.</td></tr>
</tbody></table></div>
<p>Everything the installer downloads outside a package repository is checked against the <code>SHA256SUMS</code> of its release first, and a mismatch deletes the file and stops. Every command that changes your system is printed before it runs.</p>
${keyNote}

<h2 id="read-it-before-you-run-it">Read it before you run it</h2>
<p>Piping a script into a shell means trusting that script, so read it first: it is one plain POSIX <code>sh</code> file of ${installScript.split("\n").length - 1} lines, and <a href="${script}">the whole text is on this site</a>. It changes nothing until the last line has arrived. It is the same file that lives in the repository as <code>scripts/install.sh</code>. To run a saved copy instead:</p>
${sh(`curl -fsS ${SITE_BASE}/install.sh -o install.sh\nless install.sh\nsh install.sh --dry-run\nsh install.sh`)}

<h2 id="update-it">Update it</h2>
${sh(`curl -fsS ${SITE_BASE}/install.sh | sh -s -- --check\ncurl -fsS ${SITE_BASE}/install.sh | sh -s -- --update`)}
<p><code>--check</code> only reports: what is installed, what is the newest release, and whether they differ. <code>--update</code> brings Hexis up to date <em>the way it was installed</em>: a repository install asks the package manager to upgrade just the <code>hexis</code> package, a downloaded package is replaced by the newer one, and a tarball or AppImage install is replaced in the same folder (files the new version no longer has are removed). The new download is checked against its <code>SHA256SUMS</code> before anything changes, so a failed or tampered download leaves the working install alone. Installs from the package repository also update with the normal <code>apt upgrade</code>, <code>dnf upgrade</code>, <code>zypper update</code> or <code>pacman -Syu</code>, and a tarball or AppImage install has a short <code>hexis-update</code> command next to the program. The update never touches your vaults.</p>

<h2 id="remove-it">Remove it</h2>
${sh(`curl -fsS ${SITE_BASE}/install.sh | sh -s -- --uninstall`)}
<p>This removes Hexis <em>and everything it keeps for your account</em>: the program or package, the repository entry the installer added, and your data folder (the vaults, the settings, whatever the window stored as cache or cookies, the launcher entry the app-icon setting made). Nothing is kept. It first prints the exact folders and asks you to type <code>REMOVE</code>; with no terminal it refuses unless you add <code>--yes</code>. Add <code>--keep-data</code> to remove only the program. Not removed: backups you made in S3 buckets (they are not on this computer) and other accounts' data on the same machine (each account removes its own). Files are deleted, not overwritten; for a stronger clean-up, first use <strong>Settings &rsaquo; Security &rsaquo; Remove Hexis from this device</strong> inside the app, which destroys the keys and overwrites the files before it removes them.</p>
<p>A package manager alone (<code>apt remove</code>, <code>dnf remove</code>, <code>zypper remove</code>, <code>pacman -R</code>) removes the program only: by the rules of every distribution it never reaches into your home folder, so your vaults and settings stay there. To leave nothing, first run <strong>Remove Hexis from this device</strong> inside the app, or use the installer's <code>--uninstall</code> above, which does both.</p>

<h2 id="android">Android</h2>
<p><a class="btn primary" href="${esc(APK_URL)}" rel="noopener noreferrer">Download the APK, version ${esc(VERSION)}</a></p>
<p>Android 9 or newer, 64-bit ARM. The file is <code>hexis-&lt;version&gt;-android-arm64.apk</code> on the <a href="${rel}" rel="noopener noreferrer">Releases page</a>, and the installer fetches and checks it for you on any computer or in Termux:</p>
${sh(`curl -fsS ${SITE_BASE}/install.sh | sh -s -- --apk`)}
<p>Then copy the file to the phone and open it (allow installs from your file manager when Android asks), or connect the phone with USB debugging on and run <code>adb install</code> with the file name. Official APKs are signed with the project's release key, so each version can update the one before it.${APK_CERT ? ` Its certificate fingerprint (SHA-256) is <code>${APK_CERT}</code>; check a downloaded file with <code>apksigner verify --print-certs</code>.` : ""} An APK with <code>-testkey</code> in its name is a test build signed with a throw-away key made by one CI run: it installs, but a later build cannot update it in place. The QR scanner on Android uses Google's ML Kit, which Hexis's privacy page describes.</p>

<h2 id="package-repositories-by-hand">Package repositories by hand</h2>
<p>If you would rather not run a script, add the repository yourself. Debian, Ubuntu and relatives:</p>
${sh(`curl -fsS ${SITE_BASE}/hexis-archive-keyring.gpg | sudo tee /usr/share/keyrings/hexis-archive-keyring.gpg >/dev/null\nprintf 'Types: deb\\nURIs: ${SITE_BASE}/apt\\nSuites: stable\\nComponents: main\\nArchitectures: amd64\\nSigned-By: /usr/share/keyrings/hexis-archive-keyring.gpg\\n' | sudo tee /etc/apt/sources.list.d/hexis.sources\nsudo apt-get update && sudo apt-get install hexis`)}
<p>Fedora and relatives:</p>
${sh(`sudo curl -fsS -o /etc/yum.repos.d/hexis.repo ${SITE_BASE}/rpm/hexis.repo\nsudo dnf install hexis`)}
<p>openSUSE:</p>
${sh(`sudo zypper addrepo ${SITE_BASE}/rpm/hexis.repo\nsudo zypper --gpg-auto-import-keys refresh\nsudo zypper install hexis`)}
<p>Arch and relatives (<code>pacman -Syu</code> updates the whole system first, as Arch requires):</p>
${sh(`curl -fsS ${SITE_BASE}/hexis-archive-keyring.asc | sudo pacman-key --add -\nsudo pacman-key --lsign-key "$(curl -fsS ${SITE_BASE}/key-fingerprint.txt)"\nprintf '\\n[hexis]\\nSigLevel = Required DatabaseRequired\\nServer = ${SITE_BASE}/arch/$arch\\n' | sudo tee -a /etc/pacman.conf\nsudo pacman -Syu hexis`)}

<h2 id="all-files">All files</h2>
<p>Builds come from the project's own CI. Get them from the <a href="${rel}" rel="noopener noreferrer">Releases page</a>: a tagged release is the stable choice, and the <a href="${rel}/tag/nightly" rel="noopener noreferrer">nightly pre-release</a> is the newest <code>main</code>.</p>
<div class="table-wrap"><table>
<thead><tr><th>Variant</th><th>File</th><th>Install by hand</th></tr></thead>
<tbody>
<tr><td>Linux, Debian / Ubuntu</td><td><code>Hexis_&lt;version&gt;_amd64.deb</code></td><td><code>sudo apt install ./Hexis_*.deb</code></td></tr>
<tr><td>Linux, Fedora / openSUSE</td><td><code>Hexis-&lt;version&gt;-1.x86_64.rpm</code></td><td><code>sudo dnf install ./Hexis-*.rpm</code></td></tr>
<tr><td>Linux, any distribution</td><td><code>Hexis_&lt;version&gt;_amd64.AppImage</code></td><td><code>chmod +x Hexis_*.AppImage &amp;&amp; ./Hexis_*.AppImage</code></td></tr>
<tr><td>Linux, plain archive</td><td><code>hexis-&lt;version&gt;-linux-x86_64.tar.gz</code></td><td>unpack, run <code>hexis</code>; needs <code>webkit2gtk-4.1</code></td></tr>
<tr><td>Linux, Arch (build from source)</td><td><a href="${REPO}/blob/${BRANCH}/packaging/arch/PKGBUILD" rel="noopener noreferrer">PKGBUILD</a></td><td><code>makepkg -si</code> in that folder</td></tr>
<tr><td>Android 9+, arm64</td><td><code>hexis-&lt;version&gt;-android-arm64.apk</code></td><td>open the file on the phone</td></tr>
</tbody></table></div>

<h2 id="verify-a-download">Verify a download</h2>
<p>Every release lists a <code>SHA256SUMS</code> file. Put it in the same folder as the files you downloaded and run:</p>
<pre><code>sha256sum -c SHA256SUMS --ignore-missing</code></pre>
<p>Every line you downloaded must say <code>OK</code>. The installer does this check for you.</p>

<h2 id="before-you-trust-it-with-anything-important">Before you trust it with anything important</h2>
<p>Hexis has had no independent security review. The <a href="${relative("download", "docs/state")}">project state page</a> lists what has and has not been verified, including that the Android build has had limited testing on real devices.</p>
</article>
`;
}

// A stable address for "the newest APK" (the README links here): it sends the browser on to the release file.
function apkBody() {
  return `
<article class="prose">
<h1>Android APK</h1>
<p>Your download of Hexis ${esc(VERSION)} should start now. If it does not, <a href="${esc(APK_URL)}" rel="noopener noreferrer">download ${esc(APK_NAME)}</a>.</p>
<p>Open the file on your phone to install it. The <a href="${relative("download/apk", "download")}#android">download page</a> shows how to check the file first.</p>
</article>
`;
}

function installScriptBody() {
  return `
<article class="prose">
<h1>The installer script</h1>
<p>This is the exact text that <code>${esc(INSTALL_CMD)}</code> runs, served as <a href="${SITE_BASE}/install.sh"><code>${esc(SITE_BASE)}/install.sh</code></a>. It is the repository file <code>scripts/install.sh</code> with this project's repository and site address filled in. Back to the <a href="${relative("download/install-script", "download")}">download page</a>.</p>
<pre class="licence">${esc(installScript)}</pre>
</article>
`;
}

// ---------------------------------------------------------------------------------------------------- build
rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, "assets", "fonts"), { recursive: true });

// fonts (OFL) copied from the packages the app already bundles, with their licences
const FONTS = [
  ["@fontsource-variable/fraunces", "fraunces-latin-wght-normal.woff2", "Fraunces"],
  ["@fontsource-variable/instrument-sans", "instrument-sans-latin-wght-normal.woff2", "Instrument Sans"],
  ["@fontsource/ibm-plex-mono", "ibm-plex-mono-latin-400-normal.woff2", "IBM Plex Mono"],
  ["@fontsource/ibm-plex-mono", "ibm-plex-mono-latin-500-normal.woff2", "IBM Plex Mono"],
];
for (const [pkg, file] of FONTS) {
  const from = join(ROOT, "node_modules", pkg, "files", file);
  if (!existsSync(from)) fail(`font missing: ${pkg}/files/${file} (run npm ci)`); else copyFileSync(from, join(OUT, "assets", "fonts", file));
}
const licenceNote = [...new Set(FONTS.map((f) => f[0]))].map((pkg) => {
  const lic = join(ROOT, "node_modules", pkg, "LICENSE");
  return `== ${pkg}\n${existsSync(lic) ? readFileSync(lic, "utf8") : "(licence file not found)"}`;
}).join("\n\n");
writeFileSync(join(OUT, "assets", "fonts", "FONT-LICENSES.txt"), licenceNote);
copyFileSync(join(ROOT, "src-tauri", "icons", "128x128.png"), join(OUT, "assets", "icon.png"));
copyFileSync(join(ROOT, "src", "assets", "logo.svg"), join(OUT, "assets", "logo.svg"));
copyFileSync(join(ROOT, "src", "assets", "logo-mark.svg"), join(OUT, "assets", "logo-mark.svg"));
copyFileSync(join(ROOT, "assets", "social-preview.png"), join(OUT, "assets", "social-preview.png"));
copyFileSync(join(ROOT, "src-tauri", "icons", "Square150x150Logo.png"), join(OUT, "assets", "apple-touch-icon.png"));
copyFileSync(join(ROOT, "site", "site.css"), join(OUT, "assets", "site.css"));
copyFileSync(join(ROOT, "site", "site.js"), join(OUT, "assets", "site.js"));
copyFileSync(join(ROOT, "assets", "app-icon.png"), join(OUT, "assets", "app-icon.png"));
// screenshots and GIFs (also used by the README), then the video and the sounds, which only the website uses
for (const [from, to] of [["assets/media", "media"], ["site/assets/media", "media"], ["site/assets/audio", "audio"]]) {
  mkdirSync(join(OUT, "assets", to), { recursive: true });
  for (const name of readdirSync(join(ROOT, from))) copyFileSync(join(ROOT, from, name), join(OUT, "assets", to, name));
}

const rendered = new Map();
for (const page of PAGES) {
  let body, toc = [], wide = false;
  if (page.kind === "home") { body = homeBody(); wide = true; }
  else if (page.kind === "download") { body = downloadBody(); }
  else if (page.kind === "installscript") { body = installScriptBody(); idsOf.set(page.slug, new Set()); }
  else if (page.kind === "apk") { body = apkBody(); idsOf.set(page.slug, new Set()); }
  else if (page.plain) { body = `<h1>${esc(page.title)}</h1><pre class="licence">${esc(read(page.src))}</pre>`; idsOf.set(page.slug, new Set()); }
  else { ({ html: body, toc } = renderMarkdown(page)); }
  if (page.kind === "download") idsOf.set(page.slug, new Set(["linux-one-command", "what-the-installer-does", "read-it-before-you-run-it", "update-it", "remove-it", "android", "package-repositories-by-hand", "all-files", "verify-a-download", "before-you-trust-it-with-anything-important"]));
  if (page.kind === "home") idsOf.set(page.slug, new Set(["demo", "install", "features"]));
  rendered.set(page.slug, { body, toc, wide });
}
// the download page links to docs/state from a hand-written page: record it for the checker
links.push({ from: "download", target: "docs/state", frag: undefined });
links.push({ from: "", target: "download", frag: "what-the-installer-does" });
links.push({ from: "download", target: "download/install-script", frag: undefined });
links.push({ from: "download/install-script", target: "download", frag: undefined });
links.push({ from: "download/apk", target: "download", frag: "android" });

for (const page of PAGES) {
  const r = rendered.get(page.slug);
  const dir = page.slug === "" ? OUT : join(OUT, page.slug);
  mkdirSync(dir, { recursive: true });
  let html = shell(page, r.body, { toc: r.toc, wide: r.wide });
  // the download page and the home page write their own <article>/<section> wrappers; the markdown pages get one from the shell
  if (page.kind === "apk") html = html.replace('<meta charset="utf-8">\n', `<meta charset="utf-8">\n<meta http-equiv="refresh" content="0; url=${esc(APK_URL)}">\n<meta name="robots" content="noindex">\n`);
  if (page.kind === "download" || page.kind === "installscript" || page.kind === "apk") html = html.replace(/<article class="prose">\n<article class="prose">/, '<article class="prose">').replace(/<\/article>\n<\/article>/, "</article>");
  writeFileSync(join(dir, "index.html"), html);
}

// link and anchor check
for (const l of links) {
  if (!bySlug.has(l.target)) { fail(`${l.from}: link to unknown page ${l.target}`); continue; }
  if (l.frag && !idsOf.get(l.target)?.has(l.frag)) fail(`${l.from}: anchor #${l.frag} does not exist on ${l.target || "home"}`);
}
// no third-party requests in any generated page, one script (our own), and every local file a page names exists
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
let files = 0;
for (const f of walk(OUT).filter((x) => x.endsWith(".html"))) {
  const html = readFileSync(f, "utf8");
  const here = f.replace(OUT, "");
  for (const m of html.matchAll(/<(?:script|img|link|iframe|source|video|audio)\b[^>]*?\b(?:src|href|poster)="(https?:)?\/\/[^"]*"/gi)) {
    if (/<link\b[^>]*rel="canonical"/.test(m[0])) continue;
    fail(`${here}: loads a remote resource: ${m[0].slice(0, 120)}`);
  }
  for (const m of html.matchAll(/<script\b([^>]*)>/gi)) {
    if (!/application\/ld\+json/.test(m[1]) && !/^ src="(\.\/|(\.\.\/)+)assets\/site\.js" defer$/.test(m[1])) fail(`${here}: contains a script that is not site.js`);
  }
  for (const tag of html.matchAll(/<(?:a|img|link|script|source|video)\b[^>]*>/gi)) {
    for (const [, path] of tag[0].matchAll(/\s(?:src|href|poster)="([^"]*)"/g)) {
      if (/^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(path)) continue;
      const clean = path.split(/[?#]/)[0];
      let target = resolve(dirname(f), clean);
      if (clean.endsWith("/") || clean === "." || clean === "") target = join(target, "index.html");
      files++;
      if (!existsSync(target)) fail(`${here}: missing file: ${path}`);
    }
  }
}
if (/https?:\/\//.test(read("site/site.js"))) fail("site/site.js names another host");

// 404, robots, sitemap, llms.txt, .nojekyll (the 404 page is written after the checks: it can be served at any depth)
const page404 = { slug: "404", title: "Page not found", group: "start", desc: "This page does not exist." };
writeFileSync(join(OUT, "404.html"), shell({ ...page404, slug: "" }, `<article class="prose"><h1>Page not found</h1><p>That address does not exist on this site. Start from the <a href="./">home page</a> or the <a href="docs/architecture/">documentation</a>.</p></article>`, { }).replace(/<link rel="canonical"[^>]*>\n/, ""));
writeFileSync(join(OUT, "robots.txt"), `User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}sitemap.xml\n`);
const today = new Date().toISOString().slice(0, 10);
writeFileSync(join(OUT, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${PAGES.filter((p) => !p.hidden).map((p) => `  <url><loc>${esc(SITE_URL + pageHref(p))}</loc><lastmod>${today}</lastmod></url>`).join("\n")}\n</urlset>\n`);
writeFileSync(join(OUT, "llms.txt"), `# Hexis\n\n> ${bySlug.get("").desc}\n\n${PAGES.filter((p) => p.slug && !p.hidden).map((p) => `- [${p.title}](${SITE_URL}${pageHref(p)}): ${p.desc}`).join("\n")}\n`);
writeFileSync(join(OUT, ".nojekyll"), "");
writeFileSync(join(OUT, "install.sh"), installScript, { mode: 0o755 });

if (errors.length) {
  console.error(`\nsite build FAILED with ${errors.length} problem(s):`);
  for (const e of errors) console.error("  - " + e);
  process.exit(1);
}
console.log(`site built: ${PAGES.length} pages -> ${OUT.replace(ROOT + "/", "")}  (links checked: ${links.length}, local files: ${files}; version ${VERSION}; SITE_URL=${SITE_URL})`);
