#!/usr/bin/env python3
"""Build the dashboard's /docs page from docs/v2/README.md.

    python3 docs/v2/build-docs.py

Writes services/index/public/docs.html and one SVG per Mermaid block in
services/index/public/docs/. Needs python3 with the markdown module, npx
(it runs @mermaid-js/mermaid-cli@11) and Chrome at $CHROME (default
/usr/bin/google-chrome). The page uses the dashboard's own market.css and
loads no script, no Mermaid and no markdown library at runtime.
"""
import base64, html, json, os, posixpath, re, subprocess, sys, tempfile
import markdown

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SOURCE = os.path.join(ROOT, "docs/v2/README.md")
PUBLIC = os.path.join(ROOT, "services/index/public")
REPO = "https://github.com/Ansh-699/longtail-equinox-index/blob/main/"

# The dashboard's palette (market.css). Text is measured in DejaVu Sans, which is wider than
# Manrope, and shown in Manrope embedded in each SVG, so a label never overflows its box.
FONT = "Manrope, DejaVu Sans, sans-serif"
MERMAID = {
    "theme": "base", "fontFamily": FONT,
    "flowchart": {"htmlLabels": False, "wrappingWidth": 260, "curve": "basis"},
    "sequence": {"mirrorActors": False, "actorMargin": 24, "width": 120, "boxMargin": 8, "messageMargin": 34, "messageFontSize": 15, "actorFontSize": 15, "noteFontSize": 14},
    "themeVariables": {
        "darkMode": True, "fontFamily": FONT, "fontSize": "15px", "background": "#0d101b",
        "primaryColor": "#151b2e", "primaryTextColor": "#f6f7ff", "primaryBorderColor": "#5d72b4",
        "secondaryColor": "#151b2e", "tertiaryColor": "#0d101b", "lineColor": "#8f97ad", "textColor": "#c5cce1",
        "clusterBkg": "#0a0d17", "clusterBorder": "#2d3349", "titleColor": "#a1a8be", "edgeLabelBackground": "#0d101b",
        "actorBkg": "#151b2e", "actorBorder": "#5d72b4", "actorTextColor": "#f6f7ff", "actorLineColor": "#3a4160",
        "signalColor": "#c5cce1", "signalTextColor": "#f6f7ff", "labelBoxBkgColor": "#151b2e",
        "labelBoxBorderColor": "#5d72b4", "labelTextColor": "#f6f7ff", "loopTextColor": "#a1a8be",
        "noteBkgColor": "#1b2033", "noteTextColor": "#dfe4f5", "noteBorderColor": "#3f4866",
        "activationBkgColor": "#1b2033", "activationBorderColor": "#5d72b4", "sequenceNumberColor": "#0d101b",
        "labelBackgroundColor": "#0d101b", "stateLabelColor": "#f6f7ff", "transitionColor": "#8f97ad",
        "transitionLabelColor": "#c5cce1", "compositeBackground": "#0a0d17",
    },
}


def slug(text):
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def render(blocks, tmp):
    """Each Mermaid block -> SVG text. A block that does not parse stops the build."""
    font = base64.b64encode(open(os.path.join(PUBLIC, "manrope.woff2"), "rb").read()).decode()
    css = os.path.join(tmp, "font.css")
    open(css, "w").write("@font-face{font-family:Manrope;font-weight:200 800;src:url(data:font/woff2;base64,%s) format('woff2')}" % font)
    config, puppeteer = os.path.join(tmp, "mermaid.json"), os.path.join(tmp, "puppeteer.json")
    json.dump(MERMAID, open(config, "w"))
    json.dump({"executablePath": os.environ.get("CHROME", "/usr/bin/google-chrome"), "args": ["--no-sandbox", "--headless=new"]}, open(puppeteer, "w"))
    out = []
    for i, (name, code) in enumerate(blocks):
        src, svg = os.path.join(tmp, name + ".mmd"), os.path.join(tmp, name + ".svg")
        open(src, "w").write(code)
        subprocess.run(["npx", "-y", "@mermaid-js/mermaid-cli@11", "-q", "-p", puppeteer, "-c", config, "-C", css,
                        "-b", "transparent", "-I", name, "-i", src, "-o", svg],
                       check=True, env={**os.environ, "PUPPETEER_SKIP_DOWNLOAD": "1"})
        out.append(open(svg).read())
    return out


def link(href):
    """Relative links of the markdown point into the repository on GitHub."""
    if re.match(r"^([a-z]+:|#|/)", href):
        return href
    path, _, frag = href.partition("#")
    return REPO + posixpath.normpath(posixpath.join("docs/v2", path)) + ("#" + frag if frag else "")


def main():
    text = open(SOURCE).read()
    blocks, heading = [], "diagram"

    def stash(match):
        name = slug(heading)
        names = [n for n, _ in blocks]
        name = name if name not in names else f"{name}-{len(blocks) + 1}"
        blocks.append((name, match.group(1)))
        return f"\n\nDIAGRAM{len(blocks) - 1}\n\n"

    parts = []
    for chunk in re.split(r"(?m)^(#{2,3} .+)$", text):
        if re.match(r"#{2,3} ", chunk):
            heading = chunk.lstrip("#").strip()
            parts.append(chunk)
        else:
            parts.append(re.sub(r"```mermaid\n(.*?)```", stash, chunk, flags=re.S))
    md = markdown.Markdown(extensions=["tables", "fenced_code", "toc", "sane_lists"],
                           extension_configs={"toc": {"toc_depth": "2-3"}})
    body = md.convert("".join(parts))

    with tempfile.TemporaryDirectory(dir=os.environ.get("TMPDIR")) as tmp:
        svgs = render(blocks, tmp)
    os.makedirs(os.path.join(PUBLIC, "docs"), exist_ok=True)
    for old in os.listdir(os.path.join(PUBLIC, "docs")):
        if old.endswith(".svg") and old[:-4] not in [n for n, _ in blocks]:
            os.remove(os.path.join(PUBLIC, "docs", old))
    for i, ((name, _), svg) in enumerate(zip(blocks, svgs)):
        open(os.path.join(PUBLIC, "docs", name + ".svg"), "w").write(svg)
        box = re.search(r'viewBox="[-\d.]+ [-\d.]+ ([\d.]+) ([\d.]+)"', svg)
        w, h = (round(float(v)) for v in box.groups())
        title = html.escape(name.replace("-", " ").capitalize())
        figure = (f'<figure><img src="/docs/{name}.svg" width="{w}" height="{h}" style="--w:{w}px" '
                  f'alt="Diagram: {title}. Its Mermaid source is in docs/v2/README.md." loading="lazy">'
                  f'<figcaption><a href="/docs/{name}.svg">Open the diagram</a></figcaption></figure>')
        body = body.replace(f"<p>DIAGRAM{i}</p>", figure)
    body = re.sub(r'href="([^"]+)"', lambda m: f'href="{html.escape(link(html.unescape(m.group(1))))}"', body)
    body = re.sub(r"<table>", '<div class="table"><table>', body).replace("</table>", "</table></div>")
    body = re.sub(r"<h1[^>]*>.*?</h1>", "", body, count=1)

    tokens = md.toc_tokens[0]["children"] if md.toc_tokens and md.toc_tokens[0]["level"] == 1 else md.toc_tokens
    items = []
    for h2 in tokens:
        sub = "".join(f'<li class="sub"><a href="#{h3["id"]}">{h3["name"]}</a></li>' for h3 in h2["children"])
        items.append(f'<li><a href="#{h2["id"]}">{h2["name"]}</a></li>{sub}')
    toc = "<ol>" + "".join(items) + "</ol>"
    page = TEMPLATE.replace("{{toc}}", toc).replace("{{body}}", body)
    open(os.path.join(PUBLIC, "docs.html"), "w").write(page)
    print(f"docs.html and {len(blocks)} diagrams: " + ", ".join(n for n, _ in blocks))


TEMPLATE = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#06070d">
<title>Equinox docs</title>
<meta name="description" content="How Equinox works end to end: the index, the v2 program on a MagicBlock rollup, the keeper, the test bots and the terminal.">
<link rel="preload" href="/manrope.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/market.css">
<style>
.docs { display:grid; grid-template-columns:230px minmax(0,1fr); gap:clamp(32px,5vw,72px); padding-block:44px 8px }
.toc { position:sticky; top:24px; align-self:start; max-height:calc(100vh - 48px); overflow:auto; font-size:13px }
.toc .label { text-transform:uppercase; letter-spacing:.14em; font-size:11px; margin-bottom:12px }
.toc ol, .toc-m ol { list-style:none; margin:0; padding:0 }
.toc a, .toc-m a { display:block; padding:5px 0 5px 14px; color:var(--dim); border-left:1px solid var(--edge); line-height:1.4 }
.toc a:hover, .toc-m a:hover { color:white; border-left-color:var(--accent) }
.toc .sub a, .toc-m .sub a { padding-left:26px; font-size:12px }
.toc-m { display:none; margin:22px 0 26px; background:var(--panel); border:1px solid var(--edge); border-radius:14px; padding:14px 18px }
.toc-m summary { cursor:pointer; font-weight:650; font-size:14px }
.toc-m ol { margin-top:12px }
.doc { max-width:940px; min-width:0 }
.doc .kicker { margin-bottom:14px }
.doc h1 { font-size:clamp(34px,4.2vw,50px); font-weight:600; letter-spacing:-.055em; line-height:1.08 }
.doc h2 { font-size:clamp(22px,2.2vw,27px); margin:58px 0 16px; padding-top:30px; border-top:1px solid var(--edge); scroll-margin-top:16px }
.doc h3 { font-size:18px; margin:34px 0 12px; scroll-margin-top:16px }
.doc p, .doc li { color:#c2cbe3; font-size:15.5px; line-height:1.72 }
.doc p { margin-top:14px }
.doc ul, .doc ol { margin:14px 0; padding-left:22px }
.doc li + li { margin-top:7px }
.doc li::marker { color:var(--dim) }
.doc strong { color:var(--fg); font-weight:650 }
.doc a { color:var(--blue); text-decoration:underline; text-underline-offset:3px; text-decoration-color:#b9caff55; overflow-wrap:anywhere }
.doc a:hover { text-decoration-color:var(--blue) }
.doc code { font:500 .86em/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; background:#151a2b; border:1px solid #242838; border-radius:6px; padding:1px 5px; overflow-wrap:anywhere }
.doc pre { margin:16px 0; background:var(--panel); border:1px solid var(--edge); border-radius:14px; padding:16px 18px; overflow-x:auto }
.doc pre code { background:none; border:0; padding:0; font-size:13.5px; overflow-wrap:normal; color:#dfe4f5 }
.doc .table { margin:18px 0; overflow-x:auto; background:var(--panel); border:1px solid var(--edge); border-radius:14px }
.doc table { font-size:13.5px }
.doc th, .doc td { white-space:normal; text-align:left; padding:11px 14px; vertical-align:top; line-height:1.55 }
.doc th:first-child, .doc td:first-child { padding-left:16px; font-weight:inherit }
.doc thead th { font-weight:650; color:var(--fg); font-size:12.5px; background:#ffffff05 }
.doc thead:has(th:empty) { display:none }
.doc td code { white-space:nowrap }
.doc figure { margin:20px 0; padding:clamp(14px,1.4vw,20px); background:var(--panel); border:1px solid var(--edge); border-radius:20px; overflow-x:auto }
/* Never below two thirds of the drawn size: a wide diagram scrolls instead of shrinking its text away. */
.doc figure img { display:block; margin:0 auto; width:max(100%, calc(var(--w) * .64)); max-width:var(--w); height:auto }
.doc figcaption { margin-top:12px; font-size:12px; text-align:right }
.doc figcaption a { color:var(--dim) }
/* market.css turns every table into a grid on narrow screens for the issuer tables; these stay tables. */
.doc table { display:table } .doc tbody { display:table-row-group } .doc tbody tr { display:table-row; padding:0; border:0 }
.doc thead { display:table-header-group; position:static; width:auto; height:auto; overflow:visible; clip-path:none }
.doc th, .doc td { display:table-cell; border-bottom:1px solid var(--edge) } .doc tbody tr:last-child td { border-bottom:0 }
.doc td:first-child { font-size:inherit }
.doc th, .doc td { overflow-wrap:normal }
@media(max-width:1100px) {
  .docs { grid-template-columns:minmax(0,1fr); padding-top:30px }
  .toc { display:none }
  .toc-m { display:block }
}
@media(max-width:720px) {
  .doc h2 { margin-top:44px; padding-top:24px }
  .doc p, .doc li { font-size:15px }
  .doc td code { white-space:normal }
  .doc table:has(tr > :nth-child(4)) { min-width:620px }
  .doc th, .doc td { padding:10px 12px; font-size:13px }
}
</style>
</head>
<body>
<header class="top">
  <div class="head wrap">
    <a href="/" class="brand" aria-label="Equinox Index">
      <svg viewBox="0 0 42 38" fill="none" aria-hidden="true">
        <defs><linearGradient id="orb" x1="0" y1="0" x2=".8" y2="1"><stop stop-color="#fff"/><stop offset="1" stop-color="#889cff"/></linearGradient></defs>
        <circle cx="21" cy="19" r="14" fill="url(#orb)"/>
        <path d="M6 24Q21 23 35 12" stroke="#080a12" stroke-width="4"/>
        <path d="M10 17C-25 42 70 -3 31 10" stroke="#edefff" stroke-width="1.8" stroke-linecap="round"/>
      </svg>Equinox
    </a>
    <nav class="links" aria-label="Dashboard">
      <a href="/#overview">Overview</a><a href="/#issuers">Issuers</a><a href="/#replay">Replay</a>
      <a href="#coingecko-usage" class="header-method">Methodology</a>
      <a href="/docs" aria-current="page">Docs</a>
    </nav>
    <a class="chip" href="/v2">Devnet terminal
      <svg aria-hidden="true" viewBox="0 0 20 20" width="17" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 16 16 4M5 4h11v11"/></svg>
    </a>
  </div>
</header>
<main class="wrap docs">
  <aside class="toc" aria-label="On this page"><p class="label">On this page</p>{{toc}}</aside>
  <article class="doc">
    <p class="kicker"><span class="status-dot ok"></span>Solana devnet · test tokens only</p>
    <h1>Equinox docs</h1>
    <details class="toc-m"><summary>On this page</summary>{{toc}}</details>
{{body}}
  </article>
</main>
<div class="wrap">
  <footer class="row">
    <span>Built from <a href="https://github.com/Ansh-699/longtail-equinox-index/blob/main/docs/v2/README.md">docs/v2/README.md</a> by docs/v2/build-docs.py.</span>
    <a href="https://www.coingecko.com/en/api" target="_blank" rel="noopener">Data by CoinGecko API ↗</a>
  </footer>
</div>
</body>
</html>
"""

if __name__ == "__main__":
    sys.exit(main())
