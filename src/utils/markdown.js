/** A non-empty string is a note. Null, undefined, and "" are not. */
export function hasTableNote(note) {
  return typeof note === "string" && note.length > 0;
}

function safeUrl(raw) {
  const value = String(raw ?? "").trim();
  if (/^(https?:|mailto:)/i.test(value)) return value;
  return null;
}

function parseInline(text) {
  const nodes = [];
  let plain = "";
  let i = 0;

  const pushPlain = () => {
    if (!plain) return;
    nodes.push({ type: "text", text: plain });
    plain = "";
  };

  while (i < text.length) {
    if (text[i] === "`") {
      const end = text.indexOf("`", i + 1);
      if (end > i + 1) {
        pushPlain();
        nodes.push({ type: "code", text: text.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    if (text.startsWith("**", i) || text.startsWith("__", i)) {
      const marker = text.slice(i, i + 2);
      const end = text.indexOf(marker, i + 2);
      if (end > i + 2) {
        pushPlain();
        nodes.push({
          type: "strong",
          children: parseInline(text.slice(i + 2, end)),
        });
        i = end + 2;
        continue;
      }
    }

    if (text[i] === "[") {
      const close = text.indexOf("]", i + 1);
      if (close > i + 1 && text[close + 1] === "(") {
        const end = text.indexOf(")", close + 2);
        if (end !== -1) {
          const href = safeUrl(text.slice(close + 2, end));
          if (href) {
            pushPlain();
            nodes.push({
              type: "link",
              href,
              children: parseInline(text.slice(i + 1, close)),
            });
            i = end + 1;
            continue;
          }
        }
      }
    }

    const marker = text[i];
    if (
      (marker === "*" || marker === "_") &&
      text[i + 1] !== marker &&
      text[i + 1] !== " " &&
      text[i + 1] !== "\n" &&
      text[i + 1] !== undefined
    ) {
      let end = text.indexOf(marker, i + 1);
      while (end !== -1 && (text[end - 1] === " " || text[end - 1] === "\n")) {
        end = text.indexOf(marker, end + 1);
      }
      if (end > i + 1) {
        pushPlain();
        nodes.push({
          type: "em",
          children: parseInline(text.slice(i + 1, end)),
        });
        i = end + 1;
        continue;
      }
    }

    if (text[i] === "\n") {
      pushPlain();
      nodes.push({ type: "br" });
      i += 1;
      continue;
    }

    plain += text[i];
    i += 1;
  }

  pushPlain();
  return nodes;
}

function isFence(line) {
  return line.startsWith("```");
}

function isHeading(line) {
  return /^#{1,3}\s+\S/.test(line);
}

function isBullet(line) {
  return /^\s*[-*]\s+\S/.test(line);
}

function isOrdered(line) {
  return /^\s*\d+[.)]\s+\S/.test(line);
}

function isQuote(line) {
  return /^>\s?/.test(line);
}

function isRule(line) {
  return /^(-{3,}|\*{3,}|_{3,})$/.test(line.trim());
}

/**
 * Parse a small markdown subset into a JSON tree.
 * Headings, bold, italic, inline code, fenced code, lists, quotes,
 * links (http, https, mailto), and horizontal rules.
 */
export function parseMarkdown(source) {
  const lines = String(source ?? "")
    .replace(/\r\n/g, "\n")
    .split("\n");
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (isFence(line)) {
      const code = [];
      i += 1;
      while (i < lines.length && !isFence(lines[i])) {
        code.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ type: "code", text: code.join("\n") });
      continue;
    }

    if (isHeading(line)) {
      const level = line.match(/^#+/)[0].length;
      blocks.push({
        type: "h",
        level,
        children: parseInline(line.replace(/^#{1,3}\s+/, "")),
      });
      i += 1;
      continue;
    }

    if (isRule(line)) {
      blocks.push({ type: "hr" });
      i += 1;
      continue;
    }

    if (isBullet(line)) {
      const items = [];
      while (i < lines.length && isBullet(lines[i])) {
        items.push(parseInline(lines[i].replace(/^\s*[-*]\s+/, "")));
        i += 1;
      }
      blocks.push({ type: "ul", items });
      continue;
    }

    if (isOrdered(line)) {
      const items = [];
      while (i < lines.length && isOrdered(lines[i])) {
        items.push(parseInline(lines[i].replace(/^\s*\d+[.)]\s+/, "")));
        i += 1;
      }
      blocks.push({ type: "ol", items });
      continue;
    }

    if (isQuote(line)) {
      const quote = [];
      while (i < lines.length && isQuote(lines[i])) {
        quote.push(lines[i].replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push({ type: "quote", children: parseInline(quote.join("\n")) });
      continue;
    }

    if (line.trim() === "") {
      i += 1;
      continue;
    }

    const para = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !isFence(lines[i]) &&
      !isHeading(lines[i]) &&
      !isRule(lines[i]) &&
      !isBullet(lines[i]) &&
      !isOrdered(lines[i]) &&
      !isQuote(lines[i])
    ) {
      para.push(lines[i]);
      i += 1;
    }
    blocks.push({ type: "p", children: parseInline(para.join("\n")) });
  }

  return blocks;
}
