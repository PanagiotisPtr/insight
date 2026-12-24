// Downloads the pinned Meilisearch once, at build time, and checks it. The app itself never downloads anything.
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync } from 'node:fs';
import { chmod, mkdir, rename, rm } from 'node:fs/promises';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const VERSION = '1.60.2';
const BUILDS: Record<string, [file: string, sha256: string]> = {
  'darwin-arm64': ['macos-apple-silicon', 'c257a00aa20fe22ed13830ba613849e6aa688a8a20fd29bbcb503a11a2c2156d'],
  'darwin-x64': ['macos-amd64', 'a111d334571d8d38c4ad5966eb23c57cd1226efe2142ea7ffffab1e88138e20e'],
  'linux-arm64': ['linux-aarch64', '4a0ee80921333870ec1fee190da86f365b6495a67f25c3842a04eca5569ec234'],
  'linux-x64': ['linux-amd64', '81c44a22db2181fe85df5374ebf3869dc48fc2d04783fae3d170b25d1fab9f0d'],
};

export async function fetchMeilisearch(target = `${process.platform}-${process.arch}`): Promise<string> {
  const build = BUILDS[target];
  if (!build) throw new Error(`There is no Meilisearch build for ${target}.`);
  const dir = fileURLToPath(new URL(`../vendor/${target}/`, import.meta.url));
  const path = `${dir}meilisearch`;
  const stamp = `${path}-${VERSION}`;
  if (existsSync(stamp)) return stamp;
  await mkdir(dir, { recursive: true });
  console.log(`Downloading Meilisearch ${VERSION} for ${target} (about 350 MB, once)`);
  const res = await fetch(`https://github.com/meilisearch/meilisearch/releases/download/v${VERSION}/meilisearch-${build[0]}`);
  if (!res.ok || !res.body) throw new Error(`Could not download Meilisearch (HTTP ${res.status}).`);
  const hash = createHash('sha256');
  const partial = `${path}.${process.pid}.part`;
  try {
    await pipeline(
      Readable.fromWeb(res.body as never),
      new Transform({ transform(chunk, _, done) { hash.update(chunk); done(null, chunk); } }),
      createWriteStream(partial),
    );
    if (hash.digest('hex') !== build[1]) throw new Error('The Meilisearch download did not match its checksum.');
    await chmod(partial, 0o755);
    await rename(partial, stamp);
  } finally {
    await rm(partial, { force: true });
  }
  return stamp;
}

if (import.meta.main) console.log(await fetchMeilisearch(process.argv[2]));
