import { unzipSync, strFromU8 } from "fflate";

const MiB = 1024 ** 2;
export class MusicFileLimit extends Error {}

export async function readMusicXmlFile(file: File): Promise<string> {
  const mxl = /\.mxl$/i.test(file.name);
  if (file.size > (mxl ? 2 : 5) * MiB) throw new MusicFileLimit();
  const bytes = new Uint8Array(await file.arrayBuffer());
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (mxl && !isZip) throw new Error("MXL");
  if (!isZip) return new TextDecoder().decode(bytes);
  if (bytes.length > 2 * MiB) throw new MusicFileLimit();
  let entries = 0;
  let expanded = 0;
  const files = unzipSync(bytes, {
    filter({ size, originalSize, compression }) {
      // Stored entries are copied using their compressed size, even if the header disagrees.
      expanded += compression === 0 ? Math.max(size, originalSize) : originalSize;
      if (++entries > 50 || expanded > 5 * MiB) throw new MusicFileLimit();
      return true;
    },
  });
  const container = files["META-INF/container.xml"];
  const rootPath = container ? /full-path="([^"]+)"/.exec(strFromU8(container))?.[1] : undefined;
  const entry =
    (rootPath && files[rootPath]) ||
    Object.entries(files).find(([name]) => !name.startsWith("META-INF/") && /\.(xml|musicxml)$/i.test(name))?.[1];
  if (!entry) throw new Error("MXL");
  return strFromU8(entry);
}
