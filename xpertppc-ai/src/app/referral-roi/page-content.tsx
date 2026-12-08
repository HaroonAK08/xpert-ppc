'use client';

import { Tool, Out, Stat } from '@/components/tool';

import { useMemo, useState } from 'react';
import { FormField } from '@/components/form-field';
import { referralRoi } from '@/lib/extra-calculators';

export default function Page() {
  const [customers, setCustomers] = useState('200');
  const [participation, setParticipation] = useState('20');
  const [each, setEach] = useState('2');
  const [conversion, setConversion] = useState('25');
  const [reward, setReward] = useState('20');
  const [value, setValue] = useState('150');
  const result = useMemo(() => referralRoi({ customers: +customers, participation: +participation, referralsEach: +each, conversionRate: +conversion, rewardCost: +reward, customerValue: +value }), [customers, participation, each, conversion, reward, value]);

  return (
    <Tool title="Referral ROI" lede="New customers are the ones who participate, times the referrals each sends, times how many of those convert.">
      <FormField label="Existing customers" htmlFor="customers"><input id="customers" className="form-control" type="number" min="0" value={customers} onChange={(e) => setCustomers(e.target.value)} /></FormField>
      <FormField label="Who participate (%)" htmlFor="participation"><input id="participation" className="form-control" type="number" min="0" value={participation} onChange={(e) => setParticipation(e.target.value)} /></FormField>
      <FormField label="Referrals each sends" htmlFor="each"><input id="each" className="form-control" type="number" min="0" value={each} onChange={(e) => setEach(e.target.value)} /></FormField>
      <FormField label="Referrals that convert (%)" htmlFor="conversion"><input id="conversion" className="form-control" type="number" min="0" value={conversion} onChange={(e) => setConversion(e.target.value)} /></FormField>
      <FormField label="Reward cost per new customer" htmlFor="reward"><input id="reward" className="form-control" type="number" min="0" value={reward} onChange={(e) => setReward(e.target.value)} /></FormField>
      <FormField label="Value of a new customer" htmlFor="value"><input id="value" className="form-control" type="number" min="0" value={value} onChange={(e) => setValue(e.target.value)} /></FormField>
      <Out>
        <Stat label="New customers" value={result.newCustomers.toFixed(0)} />
        <Stat label="Cost to acquire one" value={result.acquisitionCost === null ? '—' : `$${result.acquisitionCost.toFixed(0)}`} />
        <Stat label="Value created" value={`$${result.value.toFixed(0)}`} />
      </Out>
    </Tool>
  );
}
