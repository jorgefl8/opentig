export const SOURCE_EDITOR_VIRTUALIZATION_LINE_THRESHOLD = 200;

/**
 * Past this length only the lines near the screen are drawn: drawing them all
 * holds the page for about a millisecond a line. A shorter file has nothing to
 * gain, and none of the estimated heights that come with it.
 */
export function shouldVirtualizeSourceEditor(
  contents: string,
  lineThreshold = SOURCE_EDITOR_VIRTUALIZATION_LINE_THRESHOLD,
): boolean {
  let lines = 1;
  for (let index = 0; index < contents.length; index += 1) {
    if (contents.charCodeAt(index) !== 10) continue;
    lines += 1;
    if (lines > lineThreshold) return true;
  }
  return false;
}
