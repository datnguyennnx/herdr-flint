function asText(value) {
  return typeof value === "string" ? value : value == null ? "" : String(value);
}

function searchableText(item) {
  if (!item || typeof item !== "object") return "";
  const fields = [asText(item.title)];
  if (item.number !== null && item.number !== undefined) {
    const number = asText(item.number).trim();
    if (number) fields.push(number, `#${number}`);
  }
  if (typeof item.author === "string") {
    fields.push(item.author);
  } else if (item.author && typeof item.author === "object") {
    fields.push(asText(item.author.login));
  }
  if (Array.isArray(item.labels)) {
    for (const label of item.labels) {
      if (typeof label === "string") fields.push(label);
      else if (label && typeof label === "object") fields.push(asText(label.name));
    }
  }
  return fields.join("\n").toLowerCase();
}

export function filterItems(items, q) {
  if (!Array.isArray(items)) return [];
  const needle = asText(q).trim().toLowerCase();
  if (!needle) return items.slice();
  return items.filter((item) => searchableText(item).includes(needle));
}
