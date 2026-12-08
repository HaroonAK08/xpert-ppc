'use client';

import { Tool, Out, Stat } from '@/components/tool';

import { useMemo, useState } from 'react';
import { FormField } from '@/components/form-field';
import { emailRoi } from '@/lib/extra-calculators';

export default function Page() {
  const [list, setList] = useState('5000');
  const [campaigns, setCampaigns] = useState('4');
  const [open, setOpen] = useState('25');
  const [click, setClick] = useState('10');
  const [conversion, setConversion] = useState('2');
  const [value, setValue] = useState('50');
  const result = useMemo(() => emailRoi({ listSize: +list, campaignsPerMonth: +campaigns, openRate: +open, clickRate: +click, conversionRate: +conversion, revenuePerConversion: +value }), [list, campaigns, open, click, conversion, value]);

  return (
    <Tool title="Email ROI" lede="Revenue is opens, then clicks, then conversions, then value. Each rate applies to the step before it.">
      <FormField label="List size" htmlFor="list"><input id="list" className="form-control" type="number" min="0" value={list} onChange={(e) => setList(e.target.value)} /></FormField>
      <FormField label="Campaigns per month" htmlFor="campaigns"><input id="campaigns" className="form-control" type="number" min="0" value={campaigns} onChange={(e) => setCampaigns(e.target.value)} /></FormField>
      <FormField label="Open rate (%)" htmlFor="open"><input id="open" className="form-control" type="number" min="0" value={open} onChange={(e) => setOpen(e.target.value)} /></FormField>
      <FormField label="Click rate of opens (%)" htmlFor="click"><input id="click" className="form-control" type="number" min="0" value={click} onChange={(e) => setClick(e.target.value)} /></FormField>
      <FormField label="Conversion rate of clicks (%)" htmlFor="conversion"><input id="conversion" className="form-control" type="number" min="0" value={conversion} onChange={(e) => setConversion(e.target.value)} /></FormField>
      <FormField label="Revenue per conversion" htmlFor="value"><input id="value" className="form-control" type="number" min="0" value={value} onChange={(e) => setValue(e.target.value)} /></FormField>
      <Out>
        <Stat label="Monthly revenue" value={money(result.monthlyRevenue)} />
        <Stat label="Annual revenue" value={money(result.annualRevenue)} />
        <Stat label="Conversions / month" value={result.conversions.toFixed(0)} />
      </Out>
    </Tool>
  );
}

function money(value: number) { return value.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }); }
