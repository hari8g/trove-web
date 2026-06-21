/** Normalize paths for comparison across agent tools and editor tabs. */
export function normalizeFilePath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/\/+$/, '');
}

export function pathsEqual(a: string, b: string): boolean {
  return normalizeFilePath(a) === normalizeFilePath(b);
}
