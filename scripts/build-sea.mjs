import { execFileSync } from "node:child_process";
import {
  copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile,
} from "node:fs/promises";
import { isBuiltin } from "node:module";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { inject } from "postject";

if (process.platform !== "linux") throw new Error("The SEA build targets Linux.");

const root = fileURLToPath(new URL("../", import.meta.url));
const output = join(root, "dist");
await mkdir(output, { recursive: true });
const work = await mkdtemp(join(output, "sea-"));

async function assetEntries(directory, prefix, recursive = false) {
  const entries = await readdir(directory, { withFileTypes: true, recursive });
  return entries.filter((entry) => entry.isFile()).map((entry) => {
    const file = join(entry.parentPath, entry.name);
    return [prefix + relative(directory, file), file];
  });
}

try {
  const main = join(work, "reposter.cjs");
  const { metafile } = await build({
    absWorkingDir: root,
    entryPoints: ["server/dist/executable.js"],
    outfile: main,
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node24",
    define: { "import.meta.url": "undefined" },
    alias: {
      bufferutil: "bufferutil/fallback.js",
      "utf-8-validate": "utf-8-validate/fallback.js",
    },
    metafile: true,
  });
  for (const { imports } of Object.values(metafile.outputs)) {
    for (const dependency of imports) {
      if (dependency.external && !isBuiltin(dependency.path))
        throw new Error(`Unbundled SEA dependency: ${dependency.path}`);
    }
  }

  const client = await assetEntries(join(root, "client/dist"), "client/", true);
  const migrations = await assetEntries(join(root, "server/migrations"), "migrations/");
  const sql = migrations.filter(([key]) => key.endsWith(".sql"));
  const blob = join(work, "reposter.blob");
  const config = join(work, "sea.json");
  await writeFile(config, JSON.stringify({
    main,
    output: blob,
    assets: Object.fromEntries([...client, ...sql]),
  }));
  execFileSync(process.execPath, ["--experimental-sea-config", config], { stdio: "inherit" });

  const binary = join(work, "reposter");
  await copyFile(process.execPath, binary);
  await inject(binary, "NODE_SEA_BLOB", await readFile(blob), {
    sentinelFuse: "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2",
  });
  const destination = join(output, "reposter");
  await rename(binary, destination);
  console.log(`Built ${relative(root, destination)} for ${process.platform}-${process.arch}`);
} finally {
  await rm(work, { recursive: true, force: true });
}
