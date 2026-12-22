// Preserve fenced code, including unfinished fences during streaming.
export function mapMarkdownProse(text: string, prose: (part: string) => string) {
  const fences = /^[ \t]*(?<fence>(?<char>`|~)\k<char>{2,})[^\n]*\n[\s\S]*?(?:^[ \t]*\k<fence>\k<char>*[ \t]*(?=\n|$)|(?![\s\S]))/gm;
  let normalized = "";
  let end = 0;
  for (const match of text.matchAll(fences)) {
    normalized += prose(text.slice(end, match.index)) + match[0];
    end = match.index + match[0].length;
  }
  return normalized + prose(text.slice(end));
}

// GFM accepts pipe-free lines as short rows. Require a separator in each
// multi-column row so generated prose doesn't become a new first cell.
export function separateTableProse(markdown: string): string {
  if (!markdown.includes("|")) return markdown;
  const delimiter = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)+\|?[ \t]*$/;
  return mapMarkdownProse(markdown.replace(/\r\n/g, "\n"), (part) => {
    const lines = part.split("\n");
    for (let i = 1; i < lines.length; i++) {
      if (!lines[i - 1]!.includes("|") || !delimiter.test(lines[i]!)) continue;
      while (lines[i + 1]?.includes("|")) i++;
      if (lines[i + 1]?.trim()) lines[i] += "\n";
    }
    return lines.join("\n");
  });
}
