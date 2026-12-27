import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { gunzipSync, zstdDecompressSync } from "node:zlib";
import { pathToFileURL } from "node:url";

const name = "fluid-soundfont-gm_3.1-5.3_all.deb";
const primary = "https://archive.ubuntu.com/ubuntu/pool/universe/f/fluid-soundfont/" + name;
const backup = process.env.THEORENONE_SOUNDS_MIRROR ??
  "https://deb.debian.org/debian/pool/main/f/fluid-soundfont/" + name;
const debHash = "eadee8a07697a15789c16c542b355cdf5bc01f97f7c19d1ac8ae237c7d73fce4";
const sfHash = "74594e8f4250680adf590507a306655a299935343583256f3b722c48a1bc1cb0";
const dir = new URL("../target/sounds/", import.meta.url);
const sf = new URL("FluidR3_GM.sf2", dir);
const license = new URL("FluidR3_GM-LICENSE.txt", dir);
const sha = bytes => createHash("sha256").update(bytes).digest("hex");

export function extract(deb) {
  if (deb.toString("ascii", 0, 8) !== "!<arch>\n") throw Error("Invalid ar");
  let tar;
  for (let i = 8; i + 60 <= deb.length;) {
    const size = Number(deb.toString("ascii", i + 48, i + 58).trim());
    if (!Number.isSafeInteger(size) || size < 0 || i + 60 + size > deb.length)
      throw Error("Invalid ar member");
    if (deb.toString("ascii", i, i + 16).trim().replace(/\/$/, "") === "data.tar.zst") {
      tar = zstdDecompressSync(deb.subarray(i + 60, i + 60 + size));
      break;
    }
    i += 60 + size + size % 2;
  }
  if (!tar) throw Error("Missing data.tar.zst");
  const files = new Map();
  for (let i = 0; i + 512 <= tar.length && tar[i];) {
    const path = tar.toString("utf8", i, i + 100).split("\0")[0];
    const size = parseInt(tar.toString("ascii", i + 124, i + 136), 8);
    if (!Number.isSafeInteger(size) || size < 0 || i + 512 + size > tar.length)
      throw Error("Invalid tar member");
    if ([0, 48].includes(tar[i + 156]))
      files.set(path.split("/").pop(), tar.subarray(i + 512, i + 512 + size));
    i += 512 + Math.ceil(size / 512) * 512;
  }
  if (!files.has("README") && files.has("README.gz"))
    files.set("README", gunzipSync(files.get("README.gz")));
  for (const file of ["FluidR3_GM.sf2", "copyright", "README"])
    if (!files.get(file)?.length) throw Error("Missing " + file);
  return [files.get("FluidR3_GM.sf2"), Buffer.concat([
    files.get("copyright"), Buffer.from("\n"), files.get("README")
  ])];
}

async function download(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(180000) });
  if (!response.ok) throw Error(url + " HTTP " + response.status);
  return Buffer.from(await response.arrayBuffer());
}

async function main() {
  const stamp = new URL(".license-sha256", dir);
  const read = file => readFile(file).catch(() => Buffer.alloc(0));
  const text = await read(license);
  if (text.length && sha(text) === String(await read(stamp)) && sha(await read(sf)) === sfHash) return;
  const deb = await download(primary).catch(error => {
    if (!backup) throw error;
    return download(backup);
  });
  if (sha(deb) !== debHash) throw Error("Debian package SHA-256 mismatch");
  const [font, notice] = extract(deb);
  if (sha(font) !== sfHash) throw Error("SoundFont SHA-256 mismatch");
  await mkdir(dir, { recursive: true });
  await writeFile(sf, font);
  await writeFile(license, notice);
  await writeFile(stamp, sha(notice));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
