'use client';

import { useState, type FormEvent } from 'react';
const styles = '\nbody{margin:0} a{color:#2563EB;text-decoration:none} a:hover{color:#1D4ED8} input,textarea,button{font-family:inherit}\n.wrap{max-width:1200px;margin:0 auto;padding:0 28px;box-sizing:border-box}\n.h2{margin:0;font-family:\'Space Grotesk\',Inter,sans-serif;font-size:36px;line-height:1.15;font-weight:700;color:#0F172A}\n.eyebrow{font-size:12px;font-weight:700;letter-spacing:.08em;color:#2563EB;text-transform:uppercase}\n.lead{margin:0;font-size:17px;line-height:1.6;color:#475569}\n.card{background:#fff;border:1px solid #E2E8F0;border-radius:16px;padding:24px;box-sizing:border-box;min-width:0}\n.btn{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:0 22px;border-radius:10px;background:#2563EB;color:#fff;font-weight:600;font-size:15px;border:1px solid #2563EB}\n.btn:hover{color:#fff;background:#1D4ED8}\n.btn2{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:0 22px;border-radius:10px;background:#fff;color:#0F172A;font-weight:600;font-size:15px;border:1px solid #CBD5E1}\n.chip{display:inline-block;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:600}\n.fld{display:flex;flex-direction:column;gap:6px;font-size:13px;font-weight:600;color:#334155}\n.inp{border:1px solid #CBD5E1;border-radius:10px;padding:12px 14px;font-size:14px;background:#fff;box-sizing:border-box;width:100%}\n.bar{height:7px;background:#E2E8F0;border-radius:4px;overflow:hidden} .bar span{display:block;height:100%}\n\n@media (max-width: 760px){[style*="grid-template-columns: repeat"]{grid-template-columns:1fr !important} h1{font-size:34px !important} .h2{font-size:28px !important} header nav{display:none !important}}\n.xpertppc-brand-mark{display:block;width:32px;height:32px;object-fit:cover;border-radius:8px}\n.ai-badge{display:inline-flex;align-items:center;min-height:22px;padding:0 7px;border-radius:999px;background:#DBEAFE;color:#1D4ED8;font-size:11px;font-weight:700}\nheader{position:sticky;top:0;z-index:20;background:rgba(255,255,255,.96)}\n@media(max-width:760px){header nav{display:none !important}[style*="grid-template-columns: repeat"]{grid-template-columns:1fr !important}h1{font-size:34px !important}.h2{font-size:28px !important}header>div,header .wrap{align-items:flex-start !important}header>div>div:last-child,header .wrap>div:last-child{width:100%}header .btn,header .btn2{flex:1}}\n@keyframes xpertppc-reveal{from{opacity:0;transform:translateY(16px)}to{opacity:1;transform:none}}@media(prefers-reduced-motion:no-preference){html{scroll-behavior:smooth}section,.card{animation:xpertppc-reveal .55s ease both;animation-timeline:view();animation-range:entry 0% cover 18%}.btn:hover,.btn2:hover,.card:hover{transform:translateY(-2px);box-shadow:0 10px 24px rgba(15,23,42,.08)}}\n@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none !important;transition:none !important}}\n';
export function HomeContent(){
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [error, setError] = useState('');

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const name = String(data.get('name') ?? '').trim();
    const email = String(data.get('email') ?? '').trim();
    const website = String(data.get('website') ?? '').trim();
    const budget = String(data.get('budget') ?? '').trim();
    const message = String(data.get('message') ?? '').trim();
    if (name.length < 2 || !email.includes('@') || !message) {
      setError('Enter your name, email, and message.');
      setStatus('error');
      return;
    }
    setStatus('sending');
    setError('');
    try {
      const response = await fetch(`https://api.xpertppc.com/api/leads`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name, email, phone: '', company: '', website, platform: 'Google Ads', monthlyBudget: budget,
          message: `XPERTPPC AI website homepage contact form.\n\n${message}`,
          source: 'contact-page', sourcePath: '/',
          customFields: { form: 'xpertppc-ai-home-contact', page: 'XPERTPPC AI homepage' },
        }),
      });
      if (!response.ok) throw new Error('request failed');
      form.reset();
      setStatus('sent');
    } catch {
      setError('Message could not be sent. Please email umer@xpertppc.com.');
      setStatus('error');
    }
  }

  return (<><style dangerouslySetInnerHTML={{__html: styles}} />
<div style={{'background': '#FFFFFF', 'fontFamily': 'Inter, system-ui, sans-serif', 'color': '#0F172A'}}>

<header style={{'borderBottom': '1px solid #E2E8F0'}}>
<div className="wrap" style={{'display': 'flex', 'flexWrap': 'wrap', 'alignItems': 'center', 'justifyContent': 'space-between', 'gap': '16px', 'paddingTop': '16px', 'paddingBottom': '16px'}}>
<a href="#top" style={{'display': 'flex', 'alignItems': 'center', 'gap': '9px', 'color': '#0F172A'}}><img className="xpertppc-brand-mark" src="/brand/logo.png" alt="XpertPPC" width="32" height="32" /><span style={{'fontFamily': '\'Space Grotesk\', Inter, sans-serif', 'fontWeight': '700', 'fontSize': '19px'}}>XPERTPPC</span><span className="ai-badge">AI</span></a>
<nav aria-label="Main" style={{'display': 'flex', 'flexWrap': 'wrap', 'gap': '26px', 'fontSize': '14px', 'fontWeight': '500'}}><a href="#how" style={{'color': '#334155'}}>How it works</a><a href="#checks" style={{'color': '#334155'}}>What we check</a><a href="#agencies" style={{'color': '#334155'}}>For agencies</a><a href="#pricing" style={{'color': '#334155'}}>Pricing</a><a href="#contact" style={{'color': '#334155'}}>Contact</a></nav>
<div style={{'display': 'flex', 'gap': '10px'}}><a href="/login/" className="btn2" style={{'minHeight': '42px'}}>Log in</a><a href="/signup/" className="btn" style={{'minHeight': '42px'}}>Start free audit</a></div>
</div>
</header>

<section id="top" style={{'background': '#F5F8FF', 'borderBottom': '1px solid #E2E8F0'}}>
<div className="wrap" style={{'display': 'flex', 'flexWrap': 'wrap', 'gap': '48px', 'alignItems': 'center', 'paddingTop': '72px', 'paddingBottom': '72px'}}>
<div style={{'flex': '1 1 440px', 'minWidth': '0', 'display': 'flex', 'flexDirection': 'column', 'gap': '22px'}}>
<span className="chip" style={{'alignSelf': 'flex-start', 'background': '#DBEAFE', 'color': '#1D4ED8'}}>Google Ads audit · read-only access</span>
<h1 style={{'margin': '0', 'fontFamily': '\'Space Grotesk\', Inter, sans-serif', 'fontSize': '52px', 'lineHeight': '1.05', 'fontWeight': '700'}}>Find the wasted spend in your Google Ads, in minutes</h1>
<p className="lead">Connect your account or MCC and get a 0–100 audit score, a wasted-spend estimate and a prioritised fix list, built on 20+ years of hands-on PPC management.</p>
<div style={{'display': 'flex', 'flexWrap': 'wrap', 'gap': '12px'}}><a href="/signup/" className="btn">Connect Google Ads, free</a><a href="/sample-report/" className="btn2">See a sample report</a></div>
<span style={{'fontSize': '13px', 'color': '#475569'}}>✓ Read-only: we never edit, pause or create anything   ✓ Works with manager (MCC) accounts</span>
</div>
<div className="card" style={{'flex': '1 1 380px', 'position': 'relative', 'display': 'flex', 'flexDirection': 'column', 'gap': '14px', 'boxShadow': '0 24px 48px rgba(16,24,40,0.12)', 'padding': '26px'}}>
<span style={{'position': 'absolute', 'top': '14px', 'right': '16px', 'fontSize': '10px', 'fontWeight': '700', 'letterSpacing': '0.06em', 'color': '#92400E', 'background': '#FEF3C7', 'padding': '3px 8px', 'borderRadius': '999px'}}>SAMPLE</span>
<span style={{'fontSize': '12px', 'fontWeight': '600', 'color': '#64748B', 'letterSpacing': '0.05em'}}>AUDIT SCORE</span>
<div style={{'display': 'flex', 'alignItems': 'baseline', 'gap': '8px'}}><span style={{'fontFamily': '\'Space Grotesk\', Inter, sans-serif', 'fontSize': '52px', 'fontWeight': '700'}}>68</span><span style={{'color': '#64748B'}}>/ 100</span><span className="chip" style={{'background': '#FEF3C7', 'color': '#92400E'}}>Needs work</span></div>
<div style={{'display': 'flex', 'justifyContent': 'space-between', 'padding': '12px 14px', 'background': '#FEF2F2', 'borderRadius': '10px'}}><span style={{'fontSize': '13px', 'fontWeight': '600', 'color': '#991B1B'}}>Estimated wasted spend (30 days)</span><span style={{'fontFamily': '\'Space Grotesk\', Inter, sans-serif', 'fontWeight': '700', 'color': '#B91C1C'}}>$1,240</span></div>
<div style={{'display': 'flex', 'flexDirection': 'column', 'gap': '10px', 'fontSize': '13px'}}>
<div><div style={{'display': 'flex', 'justifyContent': 'space-between'}}><span>Conversion tracking</span><b>90</b></div><div className="bar"><span style={{'width': '90%', 'background': '#16A34A'}}></span></div></div>
<div><div style={{'display': 'flex', 'justifyContent': 'space-between'}}><span>Bidding &amp; budgets</span><b>72</b></div><div className="bar"><span style={{'width': '72%', 'background': '#F59E0B'}}></span></div></div>
<div><div style={{'display': 'flex', 'justifyContent': 'space-between'}}><span>Keywords &amp; match types</span><b>56</b></div><div className="bar"><span style={{'width': '56%', 'background': '#F59E0B'}}></span></div></div>
<div><div style={{'display': 'flex', 'justifyContent': 'space-between'}}><span>Search terms &amp; negatives</span><b>44</b></div><div className="bar"><span style={{'width': '44%', 'background': '#EF4444'}}></span></div></div>
</div>
</div>
</div>
</section>

<section style={{'borderBottom': '1px solid #E2E8F0'}}>
<div className="wrap" style={{'display': 'grid', 'gridTemplateColumns': 'repeat(4, minmax(0, 1fr))', 'gap': '20px', 'paddingTop': '28px', 'paddingBottom': '28px', 'textAlign': 'center'}}>
<div><div style={{'fontFamily': '\'Space Grotesk\', Inter, sans-serif', 'fontSize': '30px', 'fontWeight': '700'}}>20+ years</div><div style={{'fontSize': '13px', 'color': '#475569'}}>managing paid search</div></div>
<div><div style={{'fontFamily': '\'Space Grotesk\', Inter, sans-serif', 'fontSize': '30px', 'fontWeight': '700'}}>300+</div><div style={{'fontSize': '13px', 'color': '#475569'}}>businesses served</div></div>
<div><div style={{'fontFamily': '\'Space Grotesk\', Inter, sans-serif', 'fontSize': '30px', 'fontWeight': '700'}}>33,000+ hours</div><div style={{'fontSize': '13px', 'color': '#475569'}}>Top Rated Plus on Upwork</div></div>
<div><div style={{'fontFamily': '\'Space Grotesk\', Inter, sans-serif', 'fontSize': '30px', 'fontWeight': '700'}}>Google Ads</div><div style={{'fontSize': '13px', 'color': '#475569'}}>Search, Display, Shopping, Video certified</div></div>
</div>
</section>

<section id="how">
<div className="wrap" style={{'paddingTop': '88px', 'paddingBottom': '88px', 'display': 'flex', 'flexDirection': 'column', 'gap': '40px'}}>
<div style={{'display': 'flex', 'flexDirection': 'column', 'gap': '12px', 'maxWidth': '640px'}}><span className="eyebrow">How it works</span><h2 className="h2">Three steps from connection to a cleaner account</h2></div>
<div style={{'display': 'grid', 'gridTemplateColumns': 'repeat(3, minmax(0, 1fr))', 'gap': '20px'}}>
<div className="card" style={{'display': 'flex', 'flexDirection': 'column', 'gap': '10px'}}><span style={{'width': '40px', 'height': '40px', 'borderRadius': '10px', 'background': '#DBEAFE', 'color': '#1D4ED8', 'fontWeight': '700', 'display': 'flex', 'alignItems': 'center', 'justifyContent': 'center'}}>1</span><h3 style={{'margin': '0', 'fontSize': '19px'}}>Connect read-only</h3><p style={{'margin': '0', 'fontSize': '15px', 'lineHeight': '1.6', 'color': '#475569'}}>Sign in with Google and pick one account or your whole MCC. Set your target cost per lead and budget.</p></div>
<div className="card" style={{'display': 'flex', 'flexDirection': 'column', 'gap': '10px'}}><span style={{'width': '40px', 'height': '40px', 'borderRadius': '10px', 'background': '#DBEAFE', 'color': '#1D4ED8', 'fontWeight': '700', 'display': 'flex', 'alignItems': 'center', 'justifyContent': 'center'}}>2</span><h3 style={{'margin': '0', 'fontSize': '19px'}}>Get your audit</h3><p style={{'margin': '0', 'fontSize': '15px', 'lineHeight': '1.6', 'color': '#475569'}}>We analyse up to 365 days of data against 22 rules and score 8 areas of your account.</p></div>
<div className="card" style={{'display': 'flex', 'flexDirection': 'column', 'gap': '10px'}}><span style={{'width': '40px', 'height': '40px', 'borderRadius': '10px', 'background': '#DBEAFE', 'color': '#1D4ED8', 'fontWeight': '700', 'display': 'flex', 'alignItems': 'center', 'justifyContent': 'center'}}>3</span><h3 style={{'margin': '0', 'fontSize': '19px'}}>Fix what matters first</h3><p style={{'margin': '0', 'fontSize': '15px', 'lineHeight': '1.6', 'color': '#475569'}}>Every issue comes with the evidence, estimated impact and exact steps to apply it in Google Ads.</p></div>
</div>
</div>
</section>

<section id="checks" style={{'background': '#F8FAFC', 'borderTop': '1px solid #E2E8F0', 'borderBottom': '1px solid #E2E8F0'}}>
<div className="wrap" style={{'paddingTop': '88px', 'paddingBottom': '88px', 'display': 'flex', 'flexDirection': 'column', 'gap': '40px'}}>
<div style={{'display': 'flex', 'flexDirection': 'column', 'gap': '12px', 'maxWidth': '680px'}}><span className="eyebrow">What we check</span><h2 className="h2">8 audit areas, 22 rules, checked every day</h2><p className="lead">The same checks an experienced PPC manager runs, applied to every account automatically.</p></div>
<div style={{'display': 'grid', 'gridTemplateColumns': 'repeat(4, minmax(0, 1fr))', 'gap': '16px'}}>

<div className="card" style={{'padding': '20px', 'display': 'flex', 'flexDirection': 'column', 'gap': '8px'}}><h3 style={{'margin': '0', 'fontSize': '16px'}}>Conversion tracking</h3><p style={{'margin': '0', 'fontSize': '14px', 'lineHeight': '1.55', 'color': '#475569'}}>Missing or broken conversion actions, duplicates, and actions that stopped firing.</p></div>

<div className="card" style={{'padding': '20px', 'display': 'flex', 'flexDirection': 'column', 'gap': '8px'}}><h3 style={{'margin': '0', 'fontSize': '16px'}}>Wasted spend</h3><p style={{'margin': '0', 'fontSize': '14px', 'lineHeight': '1.55', 'color': '#475569'}}>Keywords, terms, devices and locations that spend without converting.</p></div>

<div className="card" style={{'padding': '20px', 'display': 'flex', 'flexDirection': 'column', 'gap': '8px'}}><h3 style={{'margin': '0', 'fontSize': '16px'}}>Keywords &amp; match types</h3><p style={{'margin': '0', 'fontSize': '14px', 'lineHeight': '1.55', 'color': '#475569'}}>Broad keywords far over target, duplicates, conflicts and low Quality Score.</p></div>

<div className="card" style={{'padding': '20px', 'display': 'flex', 'flexDirection': 'column', 'gap': '8px'}}><h3 style={{'margin': '0', 'fontSize': '16px'}}>Search terms &amp; negatives</h3><p style={{'margin': '0', 'fontSize': '14px', 'lineHeight': '1.55', 'color': '#475569'}}>N-gram waste, missing negative lists and terms worth adding as keywords.</p></div>

<div className="card" style={{'padding': '20px', 'display': 'flex', 'flexDirection': 'column', 'gap': '8px'}}><h3 style={{'margin': '0', 'fontSize': '16px'}}>Bidding &amp; budgets</h3><p style={{'margin': '0', 'fontSize': '14px', 'lineHeight': '1.55', 'color': '#475569'}}>Budget-limited winners, targets out of line and below-first-page bids.</p></div>

<div className="card" style={{'padding': '20px', 'display': 'flex', 'flexDirection': 'column', 'gap': '8px'}}><h3 style={{'margin': '0', 'fontSize': '16px'}}>Ads &amp; assets</h3><p style={{'margin': '0', 'fontSize': '14px', 'lineHeight': '1.55', 'color': '#475569'}}>Missing sitelinks, callouts and call assets; weak or untested ads.</p></div>

<div className="card" style={{'padding': '20px', 'display': 'flex', 'flexDirection': 'column', 'gap': '8px'}}><h3 style={{'margin': '0', 'fontSize': '16px'}}>Targeting</h3><p style={{'margin': '0', 'fontSize': '14px', 'lineHeight': '1.55', 'color': '#475569'}}>Locations of interest, Search Partners, Display on Search, demographics and devices.</p></div>

<div className="card" style={{'padding': '20px', 'display': 'flex', 'flexDirection': 'column', 'gap': '8px'}}><h3 style={{'margin': '0', 'fontSize': '16px'}}>Landing pages</h3><p style={{'margin': '0', 'fontSize': '14px', 'lineHeight': '1.55', 'color': '#475569'}}>Broken final URLs and pages that convert far below the account average.</p></div>

</div>
</div>
</section>

<section id="agencies">
<div className="wrap" style={{'paddingTop': '88px', 'paddingBottom': '88px', 'display': 'flex', 'flexWrap': 'wrap', 'gap': '48px', 'alignItems': 'center'}}>
<div style={{'flex': '1 1 360px', 'minWidth': '0', 'display': 'flex', 'flexDirection': 'column', 'gap': '16px'}}>
<span className="eyebrow">For agencies and MCC owners</span>
<h2 className="h2">Every client account's health on one screen</h2>
<p className="lead">Link your manager account once. See every account in green, yellow or red, compare any two date ranges, and open the accounts that need you today.</p>
<ul style={{'margin': '0', 'paddingLeft': '20px', 'fontSize': '15px', 'lineHeight': '1.9', 'color': '#334155'}}><li>Health based on cost per conversion vs target, audit score and pacing</li><li>Date comparison: last 7 or 30 days, or year over year</li><li>Same-day alerts when tracking breaks or spend spikes</li></ul>
<a href="/signup/" className="btn" style={{'alignSelf': 'flex-start'}}>Connect your MCC</a>
</div>
<div className="card" style={{'flex': '1 1 480px', 'padding': '0', 'overflow': 'hidden', 'boxShadow': '0 24px 48px rgba(16,24,40,0.10)'}}>
<div style={{'display': 'flex', 'justifyContent': 'space-between', 'alignItems': 'center', 'padding': '14px 18px', 'borderBottom': '1px solid #E2E8F0', 'fontSize': '13px'}}><b>All accounts</b><span style={{'color': '#475569'}}>Nov 1 – 30 vs Oct 2 – 31 · sample</span></div>

<div style={{'display': 'flex', 'justifyContent': 'space-between', 'alignItems': 'center', 'gap': '12px', 'padding': '12px 18px', 'borderBottom': '1px solid #F1F5F9', 'fontSize': '13px'}}><span className="chip" style={{'background': '#FEF2F2', 'color': '#B91C1C'}}>● At risk</span><span style={{'flex': '1', 'fontWeight': '600'}}>Client 03 · Plumbing</span><span style={{'color': '#475569'}}>No conversions</span><span style={{'fontWeight': '600', 'color': '#B91C1C'}}>−100% conv.</span></div>

<div style={{'display': 'flex', 'justifyContent': 'space-between', 'alignItems': 'center', 'gap': '12px', 'padding': '12px 18px', 'borderBottom': '1px solid #F1F5F9', 'fontSize': '13px'}}><span className="chip" style={{'background': '#FEF2F2', 'color': '#B91C1C'}}>● At risk</span><span style={{'flex': '1', 'fontWeight': '600'}}>Client 04 · Law firm</span><span style={{'color': '#475569'}}>$133 / $110</span><span style={{'fontWeight': '600', 'color': '#B91C1C'}}>+21% CPA</span></div>

<div style={{'display': 'flex', 'justifyContent': 'space-between', 'alignItems': 'center', 'gap': '12px', 'padding': '12px 18px', 'borderBottom': '1px solid #F1F5F9', 'fontSize': '13px'}}><span className="chip" style={{'background': '#FFFBEB', 'color': '#B45309'}}>● Watch</span><span style={{'flex': '1', 'fontWeight': '600'}}>Client 02 · Dental clinic</span><span style={{'color': '#475569'}}>$59 / $55</span><span style={{'fontWeight': '600', 'color': '#B91C1C'}}>+7% CPA</span></div>

<div style={{'display': 'flex', 'justifyContent': 'space-between', 'alignItems': 'center', 'gap': '12px', 'padding': '12px 18px', 'borderBottom': '1px solid #F1F5F9', 'fontSize': '13px'}}><span className="chip" style={{'background': '#F0FDF4', 'color': '#15803D'}}>● Healthy</span><span style={{'flex': '1', 'fontWeight': '600'}}>Client 01 · Roofing</span><span style={{'color': '#475569'}}>$39 / $45</span><span style={{'fontWeight': '600', 'color': '#15803D'}}>−13% CPA</span></div>

<div style={{'display': 'flex', 'justifyContent': 'space-between', 'alignItems': 'center', 'gap': '12px', 'padding': '12px 18px', 'borderBottom': '1px solid #F1F5F9', 'fontSize': '13px'}}><span className="chip" style={{'background': '#F0FDF4', 'color': '#15803D'}}>● Healthy</span><span style={{'flex': '1', 'fontWeight': '600'}}>Client 05 · Apparel store</span><span style={{'color': '#475569'}}>$24 / $26</span><span style={{'fontWeight': '600', 'color': '#15803D'}}>−8% CPA</span></div>

</div>
</div>
</section>

<section style={{'background': '#0F172A', 'color': '#E2E8F0'}}>
<div className="wrap" style={{'paddingTop': '80px', 'paddingBottom': '80px', 'display': 'grid', 'gridTemplateColumns': 'repeat(2, minmax(0, 1fr))', 'gap': '24px'}}>
<div style={{'background': '#111A2E', 'border': '1px solid #1F2A44', 'borderRadius': '14px', 'padding': '28px', 'display': 'flex', 'flexDirection': 'column', 'gap': '10px'}}><span className="eyebrow" style={{'color': '#93C5FD'}}>Alerts</span><h3 style={{'margin': '0', 'fontSize': '24px', 'color': '#FFFFFF', 'fontFamily': '\'Space Grotesk\', Inter, sans-serif'}}>Know the same day something breaks</h3><p style={{'margin': '0', 'fontSize': '15px', 'lineHeight': '1.6'}}>Zero conversions, an account that stopped serving, cost spikes and budget overspend, by email or Slack.</p></div>
<div style={{'background': '#111A2E', 'border': '1px solid #1F2A44', 'borderRadius': '14px', 'padding': '28px', 'display': 'flex', 'flexDirection': 'column', 'gap': '10px'}}><span className="eyebrow" style={{'color': '#93C5FD'}}>Client reports</span><h3 style={{'margin': '0', 'fontSize': '24px', 'color': '#FFFFFF', 'fontFamily': '\'Space Grotesk\', Inter, sans-serif'}}>Weekly reports that write themselves</h3><p style={{'margin': '0', 'fontSize': '15px', 'lineHeight': '1.6'}}>KPIs vs target, what changed and next steps, branded and sent every Monday.</p></div>
</div>
</section>

<section id="expert">
<div className="wrap" style={{'paddingTop': '88px', 'paddingBottom': '88px'}}>
<div className="card" style={{'display': 'flex', 'flexWrap': 'wrap', 'gap': '32px', 'alignItems': 'center', 'padding': '36px', 'background': '#F5F8FF', 'borderColor': '#DBEAFE'}}>
<div style={{'flex': '1 1 420px', 'display': 'flex', 'flexDirection': 'column', 'gap': '10px'}}>
<span className="eyebrow">Prefer an expert to fix it?</span>
<h2 className="h2" style={{'fontSize': '30px'}}>Hand your audit to Umer Khan</h2>
<p className="lead" style={{'fontSize': '16px'}}>Google Ads certified growth strategist, founder of XpertPPC, and Top Rated Plus on Upwork. Search, Shopping, Performance Max, YouTube and tracking, managed for you.</p>
</div>
<a href="#contact" className="btn">Book a free call</a>
</div>
</div>
</section>

<section id="pricing" style={{'background': '#F8FAFC', 'borderTop': '1px solid #E2E8F0', 'borderBottom': '1px solid #E2E8F0'}}>
<div className="wrap" style={{'paddingTop': '88px', 'paddingBottom': '88px', 'display': 'flex', 'flexDirection': 'column', 'gap': '40px'}}>
<div style={{'display': 'flex', 'flexDirection': 'column', 'gap': '12px', 'alignItems': 'center', 'textAlign': 'center'}}><span className="eyebrow">Pricing</span><h2 className="h2">Plans that grow with your accounts</h2><p className="lead">Every plan starts with a free Google Ads audit. Ad spend limits are the total monthly spend of all connected accounts.</p></div>
<div style={{'display': 'grid', 'gridTemplateColumns': 'repeat(4, minmax(0, 1fr))', 'gap': '18px', 'alignItems': 'stretch'}}>
<div className="card" style={{'display': 'flex', 'flexDirection': 'column', 'gap': '14px'}}><h3 style={{'margin': '0', 'fontSize': '18px'}}>Basic</h3><div style={{'fontFamily': '\'Space Grotesk\', Inter, sans-serif', 'fontSize': '36px', 'fontWeight': '700'}}>$129<span style={{'fontSize': '15px', 'color': '#64748B', 'fontWeight': '500'}}>/mo</span></div><ul style={{'margin': '0', 'paddingLeft': '18px', 'fontSize': '14px', 'lineHeight': '1.9', 'color': '#334155', 'flex': '1'}}><li>10 Google Ads accounts</li><li>Up to $25,000 ad spend/mo</li><li>Data refreshed every 24 hours</li><li>Audit, recommendations, alerts</li><li>Live chat support</li></ul><a href="/signup/" className="btn2">Start free trial</a></div>
<div className="card" style={{'display': 'flex', 'flexDirection': 'column', 'gap': '14px', 'border': '2px solid #2563EB', 'position': 'relative'}}><span className="chip" style={{'position': 'absolute', 'top': '-13px', 'left': '24px', 'background': '#2563EB', 'color': '#fff'}}>Most popular</span><h3 style={{'margin': '0', 'fontSize': '18px'}}>Professional</h3><div style={{'fontFamily': '\'Space Grotesk\', Inter, sans-serif', 'fontSize': '36px', 'fontWeight': '700'}}>$249<span style={{'fontSize': '15px', 'color': '#64748B', 'fontWeight': '500'}}>/mo</span></div><ul style={{'margin': '0', 'paddingLeft': '18px', 'fontSize': '14px', 'lineHeight': '1.9', 'color': '#334155', 'flex': '1'}}><li>25 Google Ads accounts</li><li>Up to $100,000 ad spend/mo</li><li>Data refreshed every 12 hours</li><li>MCC all-accounts dashboard</li><li>Priority support</li></ul><a href="/signup/" className="btn">Start free trial</a></div>
<div className="card" style={{'display': 'flex', 'flexDirection': 'column', 'gap': '14px'}}><h3 style={{'margin': '0', 'fontSize': '18px'}}>Agency</h3><div style={{'fontFamily': '\'Space Grotesk\', Inter, sans-serif', 'fontSize': '36px', 'fontWeight': '700'}}>$499<span style={{'fontSize': '15px', 'color': '#64748B', 'fontWeight': '500'}}>/mo</span></div><ul style={{'margin': '0', 'paddingLeft': '18px', 'fontSize': '14px', 'lineHeight': '1.9', 'color': '#334155', 'flex': '1'}}><li>75 Google Ads accounts</li><li>Up to $250,000 ad spend/mo</li><li>Data refreshed every 12 hours</li><li>White-label client reports</li><li>Priority support</li></ul><a href="/signup/" className="btn2">Start free trial</a></div>
<div className="card" style={{'display': 'flex', 'flexDirection': 'column', 'gap': '14px'}}><h3 style={{'margin': '0', 'fontSize': '18px'}}>Enterprise</h3><div style={{'fontFamily': '\'Space Grotesk\', Inter, sans-serif', 'fontSize': '36px', 'fontWeight': '700'}}>Custom</div><ul style={{'margin': '0', 'paddingLeft': '18px', 'fontSize': '14px', 'lineHeight': '1.9', 'color': '#334155', 'flex': '1'}}><li>Custom number of accounts</li><li>Custom ad spend limit</li><li>Custom refresh cycle</li><li>Dedicated account manager</li></ul><a href="#contact" className="btn2">Contact sales</a></div>
</div>
</div>
</section>

<section id="faq">
<div className="wrap" style={{'paddingTop': '88px', 'paddingBottom': '88px', 'display': 'flex', 'flexWrap': 'wrap', 'gap': '48px'}}>
<div style={{'flex': '1 1 280px', 'display': 'flex', 'flexDirection': 'column', 'gap': '12px'}}><span className="eyebrow">FAQ</span><h2 className="h2">Questions, answered</h2></div>
<div style={{'flex': '2 1 520px', 'display': 'flex', 'flexDirection': 'column'}}>

<div style={{'borderBottom': '1px solid #E2E8F0', 'padding': '20px 0', 'display': 'flex', 'flexDirection': 'column', 'gap': '8px'}}><h3 style={{'margin': '0', 'fontSize': '17px'}}>Can XPERTPPC AI change my campaigns?</h3><p style={{'margin': '0', 'fontSize': '15px', 'lineHeight': '1.6', 'color': '#475569'}}>No. Access is read-only. We analyse and recommend; you or your team apply changes in Google Ads.</p></div>

<div style={{'borderBottom': '1px solid #E2E8F0', 'padding': '20px 0', 'display': 'flex', 'flexDirection': 'column', 'gap': '8px'}}><h3 style={{'margin': '0', 'fontSize': '17px'}}>Does it work with a manager (MCC) account?</h3><p style={{'margin': '0', 'fontSize': '15px', 'lineHeight': '1.6', 'color': '#475569'}}>Yes. Link your MCC once and every client account appears on the all-accounts dashboard.</p></div>

<div style={{'borderBottom': '1px solid #E2E8F0', 'padding': '20px 0', 'display': 'flex', 'flexDirection': 'column', 'gap': '8px'}}><h3 style={{'margin': '0', 'fontSize': '17px'}}>How much data do you analyse?</h3><p style={{'margin': '0', 'fontSize': '15px', 'lineHeight': '1.6', 'color': '#475569'}}>Up to the last 365 days, refreshed every day. Each recommendation shows the date range it used.</p></div>

<div style={{'borderBottom': '1px solid #E2E8F0', 'padding': '20px 0', 'display': 'flex', 'flexDirection': 'column', 'gap': '8px'}}><h3 style={{'margin': '0', 'fontSize': '17px'}}>How is account health decided?</h3><p style={{'margin': '0', 'fontSize': '15px', 'lineHeight': '1.6', 'color': '#475569'}}>Green, yellow or red based on cost per conversion vs your target, the audit score, budget pacing and critical alerts.</p></div>

<div style={{'borderBottom': '1px solid #E2E8F0', 'padding': '20px 0', 'display': 'flex', 'flexDirection': 'column', 'gap': '8px'}}><h3 style={{'margin': '0', 'fontSize': '17px'}}>Can you also manage the account for me?</h3><p style={{'margin': '0', 'fontSize': '15px', 'lineHeight': '1.6', 'color': '#475569'}}>Yes. Book a call and Umer Khan’s team can implement the fixes and manage your Google Ads.</p></div>

</div>
</div>
</section>

<section id="contact" style={{'background': '#F5F8FF', 'borderTop': '1px solid #E2E8F0'}}>
<div className="wrap" style={{'paddingTop': '88px', 'paddingBottom': '88px', 'display': 'flex', 'flexWrap': 'wrap', 'gap': '48px', 'alignItems': 'flex-start'}}>
<div style={{'flex': '1 1 360px', 'display': 'flex', 'flexDirection': 'column', 'gap': '16px'}}>
<span className="eyebrow">Get started</span>
<h2 className="h2">See what your Google Ads account is wasting</h2>
<p className="lead">Run the free audit now, or send a message and we'll review your account with you.</p>
<a href="/signup/" className="btn" style={{'alignSelf': 'flex-start'}}>Connect Google Ads, free</a>
</div>
<form onSubmit={onSubmit} className="card" style={{'flex': '1 1 420px', 'display': 'flex', 'flexDirection': 'column', 'gap': '14px', 'padding': '28px'}} aria-label="Contact form">
<div style={{'display': 'grid', 'gridTemplateColumns': 'repeat(2, minmax(0, 1fr))', 'gap': '14px'}}><label className="fld">Name<input name="name" className="inp" placeholder="Your name" required minLength={2} /></label><label className="fld">Email<input name="email" className="inp" type="email" placeholder="you@company.com" required /></label></div>
<label className="fld">Website<input name="website" className="inp" placeholder="https://" /></label>
<label className="fld">Monthly Google Ads budget<input name="budget" className="inp" placeholder="e.g. $3,000" /></label>
<label className="fld">Message<textarea name="message" className="inp" rows={4} placeholder="What would you like help with?" required></textarea></label>
{status === 'sent' ? <p role="status" style={{'margin': '0', 'color': '#15803D', 'fontSize': '14px'}}>Message received. The XPERTPPC AI team will follow up.</p> : null}
{status === 'error' ? <p role="alert" style={{'margin': '0', 'color': '#B91C1C', 'fontSize': '14px'}}>{error}</p> : null}
<button type="submit" className="btn" disabled={status === 'sending'}>{status === 'sending' ? 'Sending…' : 'Send message'}</button>
</form>
</div>
</section>

<footer style={{'background': '#0F172A', 'color': '#94A3B8', 'fontFamily': 'Inter, system-ui, sans-serif'}}>
<div style={{'maxWidth': '1200px', 'margin': '0 auto', 'padding': '64px 28px 28px', 'boxSizing': 'border-box', 'display': 'flex', 'flexDirection': 'column', 'gap': '40px'}}>
<div style={{'display': 'grid', 'gridTemplateColumns': 'repeat(auto-fit, minmax(170px, 1fr))', 'gap': '32px'}}>
<div style={{'display': 'flex', 'flexDirection': 'column', 'gap': '14px', 'minWidth': '0'}}>
<a href="https://xpertppc.com/" style={{'display': 'flex', 'alignItems': 'center', 'gap': '9px', 'color': '#FFFFFF', 'textDecoration': 'none'}}><img className="xpertppc-brand-mark" src="/brand/logo.png" alt="XpertPPC" width="32" height="32" /><span style={{'fontFamily': '\'Space Grotesk\', Inter, sans-serif', 'fontWeight': '700', 'fontSize': '19px'}}>XpertPPC</span></a>
<p style={{'margin': '0', 'fontSize': '14px', 'lineHeight': '1.6'}}>Google Ads audits, tools and full-funnel PPC management.</p>
<a href="https://xpertppc.com/contact" style={{'alignSelf': 'flex-start', 'display': 'inline-flex', 'alignItems': 'center', 'minHeight': '44px', 'padding': '0 18px', 'borderRadius': '10px', 'background': '#2563EB', 'color': '#FFFFFF', 'fontWeight': '600', 'fontSize': '14px', 'textDecoration': 'none'}}>Book a strategy call</a>
<a href="https://api.whatsapp.com/message/SLXP4R7SEDWWG1?autoload=1&amp;app_absent=0" style={{'color': '#34D399', 'fontSize': '14px', 'fontWeight': '600', 'textDecoration': 'none'}}>WhatsApp us now →</a>
</div>
<div style={{'display': 'flex', 'flexDirection': 'column', 'gap': '10px', 'fontSize': '14px', 'minWidth': '0'}}>
<span style={{'color': '#FFFFFF', 'fontWeight': '600', 'fontSize': '13px', 'letterSpacing': '0.04em'}}>SERVICES</span>
<a href="https://xpertppc.com/services/google-ads" style={{'color': '#CBD5E1', 'textDecoration': 'none'}}>Google Ads</a>
<a href="https://xpertppc.com/services/meta-ads" style={{'color': '#CBD5E1', 'textDecoration': 'none'}}>Meta Ads</a>
<a href="https://xpertppc.com/services/tiktok-ads" style={{'color': '#CBD5E1', 'textDecoration': 'none'}}>TikTok Ads</a>
<a href="https://xpertppc.com/services/amazon-ads" style={{'color': '#CBD5E1', 'textDecoration': 'none'}}>Amazon Ads</a>
<a href="https://xpertppc.com/services/linkedin-ads" style={{'color': '#CBD5E1', 'textDecoration': 'none'}}>LinkedIn Ads</a>
<a href="https://xpertppc.com/services/microsoft-ads" style={{'color': '#CBD5E1', 'textDecoration': 'none'}}>Microsoft Ads</a>
<a href="https://xpertppc.com/services" style={{'color': '#93C5FD', 'textDecoration': 'none'}}>All services</a>
</div>
<div style={{'display': 'flex', 'flexDirection': 'column', 'gap': '10px', 'fontSize': '14px', 'minWidth': '0'}}>
<span style={{'color': '#FFFFFF', 'fontWeight': '600', 'fontSize': '13px', 'letterSpacing': '0.04em'}}>INDUSTRIES</span>
<a href="https://xpertppc.com/industries/dermatologists" style={{'color': '#CBD5E1', 'textDecoration': 'none'}}>Dermatologists</a>
<a href="https://xpertppc.com/industries/law-firms" style={{'color': '#CBD5E1', 'textDecoration': 'none'}}>Law firms</a>
<a href="https://xpertppc.com/industries/ecommerce" style={{'color': '#CBD5E1', 'textDecoration': 'none'}}>eCommerce</a>
<a href="https://xpertppc.com/industries/local-services" style={{'color': '#CBD5E1', 'textDecoration': 'none'}}>Local services</a>
<a href="https://xpertppc.com/industries/healthcare-clinics" style={{'color': '#CBD5E1', 'textDecoration': 'none'}}>Healthcare clinics</a>
<a href="https://xpertppc.com/industries/food-beverage" style={{'color': '#CBD5E1', 'textDecoration': 'none'}}>Food &amp; beverage</a>
</div>
<div style={{'display': 'flex', 'flexDirection': 'column', 'gap': '10px', 'fontSize': '14px', 'minWidth': '0'}}>
<span style={{'color': '#FFFFFF', 'fontWeight': '600', 'fontSize': '13px', 'letterSpacing': '0.04em'}}>COMPANY</span>
<a href="https://xpertppc.com/about" style={{'color': '#CBD5E1', 'textDecoration': 'none'}}>About us</a>
<a href="https://xpertppc.com/case-study" style={{'color': '#CBD5E1', 'textDecoration': 'none'}}>Case studies</a>
<a href="https://xpertppc.com/team/umer-khan" style={{'color': '#CBD5E1', 'textDecoration': 'none'}}>Meet our expert</a>
<a href="https://xpertppc.com/google-ads-expert-upwork-umer-khan" style={{'color': '#CBD5E1', 'textDecoration': 'none'}}>Upwork profile</a>
<a href="https://xpertppc.com/faq" style={{'color': '#CBD5E1', 'textDecoration': 'none'}}>FAQ</a>
<a href="https://xpertppc.com/contact" style={{'color': '#CBD5E1', 'textDecoration': 'none'}}>Contact</a>
</div>
<div style={{'display': 'flex', 'flexDirection': 'column', 'gap': '10px', 'fontSize': '14px', 'minWidth': '0'}}>
<span style={{'color': '#FFFFFF', 'fontWeight': '600', 'fontSize': '13px', 'letterSpacing': '0.04em'}}>CONTACT</span>
<a href="mailto:umer@xpertppc.com" style={{'color': '#CBD5E1', 'textDecoration': 'none'}}>umer@xpertppc.com</a>
<a href="https://api.whatsapp.com/message/SLXP4R7SEDWWG1?autoload=1&amp;app_absent=0" style={{'color': '#CBD5E1', 'textDecoration': 'none'}}>+92 300 402 1417 (WhatsApp)</a>
<a href="tel:+15878935511" style={{'color': '#CBD5E1', 'textDecoration': 'none'}}>+1 587-893-5511</a>
<a href="tel:+971586740167" style={{'color': '#CBD5E1', 'textDecoration': 'none'}}>+971 58 674 0167</a>
<span style={{'lineHeight': '1.5'}}>3899 Cornerstone Blvd NE, Calgary, Alberta T3N 1M2, Canada</span>
</div>
</div>
<div style={{'display': 'flex', 'flexWrap': 'wrap', 'gap': '10px'}}>
<a href="https://www.linkedin.com/in/umerkhan381/" style={{'minHeight': '40px', 'display': 'inline-flex', 'alignItems': 'center', 'padding': '0 14px', 'borderRadius': '999px', 'border': '1px solid #334155', 'color': '#E2E8F0', 'fontSize': '13px', 'fontWeight': '600', 'textDecoration': 'none'}}>LinkedIn</a>
<a href="https://www.facebook.com/XpertPPC" style={{'minHeight': '40px', 'display': 'inline-flex', 'alignItems': 'center', 'padding': '0 14px', 'borderRadius': '999px', 'border': '1px solid #334155', 'color': '#E2E8F0', 'fontSize': '13px', 'fontWeight': '600', 'textDecoration': 'none'}}>Facebook</a>
<a href="https://www.youtube.com/@xpertppc" style={{'minHeight': '40px', 'display': 'inline-flex', 'alignItems': 'center', 'padding': '0 14px', 'borderRadius': '999px', 'border': '1px solid #334155', 'color': '#E2E8F0', 'fontSize': '13px', 'fontWeight': '600', 'textDecoration': 'none'}}>YouTube</a>
<a href="https://www.upwork.com/freelancers/umerkhan381" style={{'minHeight': '40px', 'display': 'inline-flex', 'alignItems': 'center', 'padding': '0 14px', 'borderRadius': '999px', 'border': '1px solid #334155', 'color': '#E2E8F0', 'fontSize': '13px', 'fontWeight': '600', 'textDecoration': 'none'}}>Upwork</a>
<a href="https://www.upwork.com/agencies/425244618658050048/" style={{'minHeight': '40px', 'display': 'inline-flex', 'alignItems': 'center', 'padding': '0 14px', 'borderRadius': '999px', 'border': '1px solid #334155', 'color': '#E2E8F0', 'fontSize': '13px', 'fontWeight': '600', 'textDecoration': 'none'}}>Upwork Agency</a>
</div>
<div style={{'borderTop': '1px solid #1E293B', 'paddingTop': '22px', 'display': 'flex', 'flexWrap': 'wrap', 'justifyContent': 'space-between', 'gap': '14px', 'fontSize': '13px'}}>
<span>© 2026 XpertPPC. Google Ads is a trademark of Google LLC.</span>
<span style={{'display': 'flex', 'flexWrap': 'wrap', 'gap': '20px'}}><a href="/privacy/" style={{'color': '#CBD5E1', 'textDecoration': 'none'}}>Privacy policy</a><a href="/terms/" style={{'color': '#CBD5E1', 'textDecoration': 'none'}}>Terms of service</a><a href="https://xpertppc.com/sitemap.xml" style={{'color': '#CBD5E1', 'textDecoration': 'none'}}>Sitemap</a></span>
</div>
</div>
</footer>

</div>
</>);}
