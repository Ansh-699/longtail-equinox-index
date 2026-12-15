// The top README is published unchanged in the public copy of this repository, which is a subset.
// So every relative link, every picture and every `npm run` name in it must exist in that subset.
// The lists below mirror the staging rule of the public copy. A path added here must be added there.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const root = new URL("..", import.meta.url).pathname;
const readme = readFileSync(`${root}README.md`, "utf8");

const TREES = "programs clients app features components public lib config services/index services/market-maker/src services/market-maker/tests services/keeper-v2/src scripts/v2 toolchain".split(" ");
const FILES = new Set(`Cargo.toml Cargo.lock LICENSE .env.example .gitignore README.md package.json package-lock.json tsconfig.json vitest.config.ts next.config.ts postcss.config.mjs rustfmt.toml eslint.config.mjs
  services/market-maker/Cargo.toml services/market-maker/Cargo.lock scripts/e2e/index-live.mts scripts/e2e/index.mts scripts/e2e/v2.mts scripts/e2e/harness.mts
  scripts/install-equinox-toolchain.sh scripts/verify-sbf-artifact.py scripts/secret-scan.sh
  docs/screenshots/05-sample-index.png docs/screenshots/06-sample-replay.png docs/screenshots/07-sample-mobile.png docs/screenshots/08-terminal.png
  docs/screenshots/09-index-live.png docs/screenshots/10-index-live-phone.png
  docs/v2/architecture.md docs/v2/cost.md docs/v2/README.md`.split(/\s+/));
const DROPPED = ["services/index/deploy/", "app/README.md", "programs/equinox/README.md", "clients/equinox/README.md"];
// The nine root scripts the public package.json keeps, and those of the index service, whose package.json is published whole.
const SCRIPTS = new Set([
  ..."dev build start test lint build:equinox-v2 check:secrets check:equinox-v2-fixtures generate:equinox-v2-fixtures".split(" "),
  ...Object.keys(JSON.parse(readFileSync(`${root}services/index/package.json`, "utf8")).scripts ?? {}),
]);

const tracked = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8" }).split("\n").filter(Boolean);
const published = new Set(tracked.filter((f) => !DROPPED.some((d) => f.startsWith(d)) && (FILES.has(f) || TREES.some((t) => f.startsWith(`${t}/`)))));
const inPublicCopy = (target) => published.has(target) || [...published].some((f) => f.startsWith(`${target.replace(/\/$/, "")}/`));

test("every relative link and picture of the README is in the public copy", () => {
  const targets = [...readme.matchAll(/\]\(([^)\s]+)/g), ...readme.matchAll(/(?:src|href|srcset)="([^"]+)"/g)].map((m) => m[1])
    .filter((to) => !/^([a-z]+:|#)/.test(to)).map((to) => to.split("#")[0].split("?")[0]);
  assert.ok(targets.length > 10, "the README has links to check");
  assert.deepEqual(targets.filter((to) => !inPublicCopy(to)), []);
});

test("the README names no media file and no npm script the public package.json lacks", () => {
  assert.deepEqual([...readme.matchAll(/[\w./-]+\.(?:mp4|srt|webm)\b/g)].map((m) => m[0]), []);
  assert.deepEqual([...new Set([...readme.matchAll(/\bnpm run ([\w:.-]+)/g)].map((m) => m[1]))].filter((name) => !SCRIPTS.has(name)), []);
});

test("the README says once, with a time, what is running", () => {
  assert.equal(readme.match(/^## Deployed state \(\d{1,2} \w{3} \d{4}, \d{2}:\d{2} UTC\)$/gm)?.length, 1);
});
