export type ViabilityInput = { jobValue: number; closeRate: number; grossMargin: number };

/** The most a click can cost before the margin on a closed job is gone. */
export function maxCostPerClick({ jobValue, closeRate, grossMargin }: ViabilityInput): number | null {
  if (closeRate <= 0 || grossMargin <= 0) return null;
  return jobValue * (closeRate / 100) * (grossMargin / 100);
}

export type SchemaInput = { name: string; type: string; street: string; city: string; region: string; phone: string; url: string };

export function localBusinessSchema(input: SchemaInput): object {
  return {
    '@context': 'https://schema.org',
    '@type': input.type || 'LocalBusiness',
    name: input.name,
    telephone: input.phone || undefined,
    url: input.url || undefined,
    address: {
      '@type': 'PostalAddress',
      streetAddress: input.street || undefined,
      addressLocality: input.city || undefined,
      addressRegion: input.region || undefined,
    },
  };
}
