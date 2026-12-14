const COLUMN_LABELS: Record<string, string> = {
  os: "operating system",
  os_name: "operating system",
  ua_os: "operating system",
  ua_browser: "browser",
  ua_device_type: "device type",
  geo_country: "country",
  utm_source: "UTM source",
  utm_medium: "UTM medium",
  utm_campaign: "UTM campaign",
  source: "traffic source",
  medium: "traffic medium",
};

/** "page_views" and "Page Views" both read as "page views". */
export function humanize(value: string): string {
  return value
    .replace(/[_\-.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function getColumnLabel(column: { column: string; name?: string }) {
  const override = COLUMN_LABELS[column.column.toLowerCase()];
  if (override) return override;
  const name = column.name && column.name.trim() ? column.name : column.column;
  return humanize(name);
}

export function pluralize(phrase: string): string {
  const words = phrase.split(" ");
  const last = words.pop() ?? "";
  let plural: string;
  if (/[^aeiou]y$/i.test(last)) {
    plural = last.slice(0, -1) + "ies";
  } else if (/(s|x|z|ch|sh)$/i.test(last)) {
    plural = last + "es";
  } else {
    plural = last + "s";
  }
  return [...words, plural].join(" ");
}

export function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function factTableReason(name: string): string {
  return `Based on your ${name} fact table`;
}
