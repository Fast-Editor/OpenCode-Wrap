// Minimal YAML-subset parser — zero dependencies.
//
// Supports exactly what a keel.yaml needs:
//   - nested mappings (indentation-based, spaces only)
//   - sequences of scalars and of mappings (`- key: value`)
//   - scalars: quoted strings, numbers, true/false, null, bare strings
//   - `#` line comments (outside quotes)
//
// It deliberately does NOT support flow syntax ([a, b]), block scalars (|, >),
// anchors, or tabs. Those throw, so a malformed config fails loudly rather than
// silently misparsing.

function stripComment(line) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "'" && !inDouble) inSingle = !inSingle;
    else if (c === '"' && !inSingle) inDouble = !inDouble;
    else if (c === "#" && !inSingle && !inDouble) {
      // A '#' only starts a comment when preceded by whitespace or at col 0.
      if (i === 0 || /\s/.test(line[i - 1])) return line.slice(0, i);
    }
  }
  return line;
}

function parseScalar(raw) {
  const s = raw.trim();
  if (s === "" || s === "~" || s === "null") return null;
  if (s === "true") return true;
  if (s === "false") return false;
  if (s === "[]") return [];
  if (s === "{}") return {};
  if (
    (s.startsWith('"') && s.endsWith('"') && s.length >= 2) ||
    (s.startsWith("'") && s.endsWith("'") && s.length >= 2)
  ) {
    const inner = s.slice(1, -1);
    return s[0] === '"'
      ? inner.replace(/\\"/g, '"').replace(/\\n/g, "\n")
      : inner.replace(/''/g, "'");
  }
  if (/^-?\d+$/.test(s)) return parseInt(s, 10);
  if (/^-?\d*\.\d+$/.test(s)) return parseFloat(s);
  return s;
}

function matchKey(content) {
  const m = content.match(/^([^:]+):(?:\s+(.*))?$/);
  if (!m) return null;
  return { key: m[1].trim(), inline: m[2] !== undefined ? m[2] : "" };
}

export function parseYaml(text) {
  if (/\t/.test(text)) throw new Error("keel.yaml: tabs are not allowed for indentation");
  const lines = [];
  const rawLines = text.replace(/\r\n?/g, "\n").split("\n");
  rawLines.forEach((line, idx) => {
    const noComment = stripComment(line);
    if (noComment.trim() === "") return;
    const indent = noComment.length - noComment.trimStart().length;
    lines.push({ indent, content: noComment.trim(), lineNo: idx + 1 });
  });
  if (lines.length === 0) return {};

  function parseBlock(arr, i, indent) {
    if (arr[i].content.startsWith("- ") || arr[i].content === "-") {
      return parseSeq(arr, i, indent);
    }
    return parseMap(arr, i, indent);
  }

  function parseMap(arr, i, indent) {
    const obj = {};
    while (i < arr.length && arr[i].indent === indent) {
      if (arr[i].content.startsWith("- ")) {
        throw new Error(`keel.yaml:${arr[i].lineNo}: unexpected sequence item in mapping`);
      }
      const kv = matchKey(arr[i].content);
      if (!kv) throw new Error(`keel.yaml:${arr[i].lineNo}: expected 'key: value'`);
      i++;
      if (kv.inline !== "") {
        obj[kv.key] = parseScalar(kv.inline);
      } else if (i < arr.length && arr[i].indent > indent) {
        const [val, ni] = parseBlock(arr, i, arr[i].indent);
        obj[kv.key] = val;
        i = ni;
      } else {
        obj[kv.key] = null;
      }
    }
    return [obj, i];
  }

  function parseSeq(arr, i, indent) {
    const out = [];
    while (
      i < arr.length &&
      arr[i].indent === indent &&
      (arr[i].content === "-" || arr[i].content.startsWith("- "))
    ) {
      const rest = arr[i].content === "-" ? "" : arr[i].content.slice(2).trim();
      const kv = rest === "" ? null : matchKey(rest);
      if (kv) {
        // Mapping item: synthesize the first key line at indent+2, then gather
        // every following line indented deeper than the dash into this item.
        const childIndent = indent + 2;
        const synthetic = [{ indent: childIndent, content: rest, lineNo: arr[i].lineNo }];
        i++;
        while (i < arr.length && arr[i].indent > indent) {
          synthetic.push(arr[i]);
          i++;
        }
        const [val] = parseMap(synthetic, 0, childIndent);
        out.push(val);
      } else if (rest === "") {
        i++;
        if (i < arr.length && arr[i].indent > indent) {
          const [val, ni] = parseBlock(arr, i, arr[i].indent);
          out.push(val);
          i = ni;
        } else {
          out.push(null);
        }
      } else {
        out.push(parseScalar(rest));
        i++;
      }
    }
    return [out, i];
  }

  const baseIndent = lines[0].indent;
  const [value] = parseBlock(lines, 0, baseIndent);
  return value;
}
