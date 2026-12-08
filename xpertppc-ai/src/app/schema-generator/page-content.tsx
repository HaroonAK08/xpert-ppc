'use client';

import { useMemo, useState } from 'react';
import { FormField } from '@/components/form-field';
import { Tool } from '@/components/tool';
import { localBusinessSchema } from '@/lib/page-tools';

export default function Page() {
  const [fields, setFields] = useState({ name: '', type: 'LocalBusiness', street: '', city: '', region: '', phone: '', url: '' });
  const schema = useMemo(() => JSON.stringify(localBusinessSchema(fields), null, 2), [fields]);

  function update(key: string, value: string) {
    setFields((current) => ({ ...current, [key]: value }));
  }

  return (
    <Tool title="Local business schema" lede="Formats the details you enter as JSON-LD. Paste it into the head of your site. It does not check whether the details are right.">
      {(['name', 'type', 'street', 'city', 'region', 'phone', 'url'] as const).map((key) => (
        <FormField key={key} label={key[0].toUpperCase() + key.slice(1)} htmlFor={key}>
          <input id={key} className="form-control" value={fields[key]} onChange={(e) => update(key, e.target.value)} />
        </FormField>
      ))}
      <pre className="note" style={{ whiteSpace: 'pre-wrap' }}>{schema}</pre>
    </Tool>
  );
}
