/**
 * File extension for a favicon blob stored by Firefox, which keeps the bytes
 * the site served: PNG and ICO mostly, but SVG is common too.
 */
export function imageExtension(data: Uint8Array): string | undefined {
  const startsWith = (bytes: readonly number[], offset = 0): boolean =>
    bytes.every((byte, index) => data[offset + index] === byte);

  if (startsWith([0x89, 0x50, 0x4e, 0x47])) return "png";
  if (startsWith([0x47, 0x49, 0x46, 0x38])) return "gif";
  if (startsWith([0xff, 0xd8, 0xff])) return "jpg";
  if (startsWith([0x00, 0x00, 0x01, 0x00])) return "ico";
  if (startsWith([0x52, 0x49, 0x46, 0x46]) && startsWith([0x57, 0x45, 0x42, 0x50], 8)) return "webp";
  // SVG has no magic number; look past whitespace and an XML declaration.
  const head = new TextDecoder("utf-8").decode(data.subarray(0, 512)).trimStart();
  if (head.startsWith("<svg") || head.startsWith("<?xml")) return "svg";
  return undefined;
}
