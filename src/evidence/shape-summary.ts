function typeName(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

export function summarizeJsonShape(value: unknown): string {
  if (Array.isArray(value)) {
    if (value.length === 0) return 'Array(0)';
    const keys = new Set(value.flatMap((item) => item && typeof item === 'object' && !Array.isArray(item) ? Object.keys(item) : []));
    const fields = [...keys].sort().map((key) => {
      const sample = value.find((item) => item && typeof item === 'object' && key in item) as Record<string, unknown> | undefined;
      return `${key}: ${typeName(sample?.[key])}`;
    });
    return `Array(${value.length}) of { ${fields.join(', ')}${fields.length ? ', ...' : ''} }`;
  }
  if (value && typeof value === 'object') {
    return `{ ${Object.entries(value).map(([key, item]) => `${key}: ${summarizeJsonShape(item)}`).join(', ')} }`;
  }
  return typeName(value);
}
