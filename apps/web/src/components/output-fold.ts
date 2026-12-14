export const OUTPUT_FOLD_LINES = 40;
export const OUTPUT_FOLD_BYTES = 4096;

export function outputOverflows(text: string): boolean {
  if (new TextEncoder().encode(text).length > OUTPUT_FOLD_BYTES) return true;
  let lines = 1;
  for (const char of text) if (char === "\n") lines += 1;
  return lines > OUTPUT_FOLD_LINES;
}

export function outputPreview(text: string): string {
  const head = text.split("\n").slice(0, OUTPUT_FOLD_LINES).join("\n");
  const bytes = new TextEncoder().encode(head);
  if (bytes.length <= OUTPUT_FOLD_BYTES) return head;
  return new TextDecoder().decode(bytes.slice(0, OUTPUT_FOLD_BYTES));
}
