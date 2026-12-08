const styles = '\nbody{margin:0} a{color:#2563EB;text-decoration:none} a:hover{color:#1D4ED8}\n.wrap{max-width:1100px;margin:0 auto;padding:0 28px;box-sizing:border-box}\n.card{background:#fff;border:1px solid #E2E8F0;border-radius:14px;padding:22px;box-sizing:border-box;min-width:0}\n.lbl{font-size:11px;color:#64748B;font-weight:600;letter-spacing:.05em;text-transform:uppercase}\n.num{font-family:\'Space Grotesk\',Inter,sans-serif;font-weight:700;font-size:28px}\n.chip{display:inline-block;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:600;white-space:nowrap}\n.bar{height:8px;background:#E2E8F0;border-radius:4px;overflow:hidden} .bar span{display:block;height:100%}\n.score-row{display:grid;grid-template-columns:220px minmax(0,1fr) 44px minmax(160px,260px);gap:14px;align-items:center}@media(max-width:760px){.score-row{grid-template-columns:minmax(0,1fr) auto !important;gap:8px 12px}.score-row .bar,.score-row>span:last-child{grid-column:1 / -1}.tbl{display:block;overflow-x:auto}}\n.btn{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:0 22px;border-radius:10px;background:#2563EB;color:#fff;font-weight:600;font-size:15px}\n.btn:hover{color:#fff;background:#1D4ED8}\n.tbl{width:100%;border-collapse:collapse;font-size:13px} .tbl th{text-align:left;color:#64748B;font-weight:600;font-size:11px;text-transform:uppercase;letter-spacing:.04em;padding:10px;border-bottom:1px solid #E2E8F0} .tbl td{padding:11px 10px;border-bottom:1px solid #F1F5F9}\n\n@media (max-width: 760px){[style*="grid-template-columns: repeat"]{grid-template-columns:1fr !important} h1{font-size:34px !important} .h2{font-size:28px !important} header nav{display:none !important}}\n.xpertppc-brand-mark{display:block;width:32px;height:32px;object-fit:cover;border-radius:8px}\n.ai-badge{display:inline-flex;align-items:center;min-height:22px;padding:0 7px;border-radius:999px;background:#DBEAFE;color:#1D4ED8;font-size:11px;font-weight:700}\nheader{position:sticky;top:0;z-index:20;background:rgba(255,255,255,.96)}\n@media(max-width:760px){header nav{display:none !important}[style*="grid-template-columns: repeat"]{grid-template-columns:1fr !important}h1{font-size:34px !important}.h2{font-size:28px !important}header>div,header .wrap{align-items:flex-start !important}header>div>div:last-child,header .wrap>div:last-child{width:100%}header .btn,header .btn2{flex:1}}\n@keyframes xpertppc-reveal{from{opacity:0;transform:translateY(16px)}to{opacity:1;transform:none}}@media(prefers-reduced-motion:no-preference){html{scroll-behavior:smooth}section,.card{animation:xpertppc-reveal .55s ease both;animation-timeline:view();animation-range:entry 0% cover 18%}.btn:hover,.btn2:hover,.card:hover{transform:translateY(-2px);box-shadow:0 10px 24px rgba(15,23,42,.08)}}\n@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none !important;transition:none !important}}\n';
export function SampleReportContent(){return (<><style dangerouslySetInnerHTML={{__html: styles}} />
<div style={{'background': '#F8FAFC', 'fontFamily': 'Inter, system-ui, sans-serif', 'color': '#0F172A'}}>

<header style={{'background': '#FFFFFF', 'borderBottom': '1px solid #E2E8F0'}}>
<div className="wrap" style={{'display': 'flex', 'justifyContent': 'space-between', 'alignItems': 'center', 'gap': '16px', 'paddingTop': '16px', 'paddingBottom': '16px'}}>
<a href="/" style={{'display': 'flex', 'alignItems': 'center', 'gap': '9px', 'color': '#0F172A'}}><img className="xpertppc-brand-mark" src="/brand/logo.png" alt="XpertPPC" width="32" height="32" /><span style={{'fontFamily': '\'Space Grotesk\', Inter, sans-serif', 'fontWeight': '700', 'fontSize': '19px'}}>XPERTPPC</span><span className="ai-badge">AI</span></a>
<a href="/signup/" className="btn" style={{'minHeight': '42px'}}>Get my own audit</a>
</div>
</header>

<div className="wrap" style={{'display': 'flex', 'flexDirection': 'column', 'gap': '20px', 'paddingTop': '36px', 'paddingBottom': '64px'}}>
<div style={{'display': 'flex', 'flexWrap': 'wrap', 'justifyContent': 'space-between', 'alignItems': 'flex-end', 'gap': '12px'}}>
<div style={{'display': 'flex', 'flexDirection': 'column', 'gap': '8px'}}><span className="chip" style={{'alignSelf': 'flex-start', 'background': '#FEF3C7', 'color': '#92400E'}}>Sample report · example data</span><h1 style={{'margin': '0', 'fontFamily': '\'Space Grotesk\', Inter, sans-serif', 'fontSize': '36px', 'fontWeight': '700'}}>Google Ads audit: Example Roofing Co.</h1><span style={{'fontSize': '14px', 'color': '#475569'}}>Lead generation · Target cost per lead $45 · Data: Nov 1 – Nov 30, 2026 vs Oct 2 – Oct 31, 2026</span></div>
</div>

<div style={{'display': 'flex', 'flexWrap': 'wrap', 'gap': '18px'}}>
<div className="card" style={{'flex': '1 1 260px', 'display': 'flex', 'flexDirection': 'column', 'alignItems': 'center', 'gap': '12px'}}>
<span className="lbl" style={{'alignSelf': 'flex-start'}}>Overall score</span>
<svg width="170" height="170" viewBox="0 0 170 170" role="img" aria-label="Audit score 68 out of 100"><circle cx="85" cy="85" r="70" fill="none" stroke="#E2E8F0" strokeWidth="14"></circle><circle cx="85" cy="85" r="70" fill="none" stroke="#F59E0B" strokeWidth="14" strokeLinecap="round" strokeDasharray="299 440" transform="rotate(-90 85 85)"></circle><text x="85" y="95" textAnchor="middle" fontFamily="Space Grotesk, Inter, sans-serif" fontSize="42" fontWeight="700" fill="#0F172A">68</text></svg>
<span className="chip" style={{'background': '#FFFBEB', 'color': '#B45309'}}>Watch: needs work</span>
</div>
<div style={{'flex': '2 1 480px', 'display': 'grid', 'gridTemplateColumns': 'repeat(2, minmax(0, 1fr))', 'gap': '18px'}}>
<div className="card"><span className="lbl">Estimated wasted spend · 30 days</span><div className="num" style={{'color': '#B91C1C'}}>$1,240</div><span style={{'fontSize': '13px', 'color': '#475569'}}>15% of $8,420 total cost</span></div>
<div className="card"><span className="lbl">Cost per lead vs target</span><div className="num">$39.35</div><span className="chip" style={{'background': '#F0FDF4', 'color': '#15803D'}}>13% under $45 target</span></div>
<div className="card"><span className="lbl">Issues found</span><div className="num">17</div><span style={{'fontSize': '13px', 'color': '#475569'}}>4 high · 8 medium · 5 low</span></div>
<div className="card"><span className="lbl">Potential gain if fixed</span><div className="num" style={{'color': '#15803D'}}>+25 leads/mo</div><span style={{'fontSize': '13px', 'color': '#475569'}}>at the same budget (estimate)</span></div>
</div>
</div>

<div className="card" style={{'display': 'flex', 'flexDirection': 'column', 'gap': '14px'}}>
<span className="lbl">Score by area</span>

<div className="score-row" style={{'fontSize': '14px'}}><span style={{'fontWeight': '600'}}>Conversion tracking</span><div className="bar"><span style={{'width': '90%', 'background': '#16A34A'}}></span></div><span style={{'fontWeight': '700', 'textAlign': 'right', 'color': '#15803D'}}>90</span><span style={{'fontSize': '13px', 'color': '#475569'}}>Lead form and calls tracked; 1 duplicate action</span></div>

<div className="score-row" style={{'fontSize': '14px'}}><span style={{'fontWeight': '600'}}>Wasted spend</span><div className="bar"><span style={{'width': '48%', 'background': '#EF4444'}}></span></div><span style={{'fontWeight': '700', 'textAlign': 'right', 'color': '#B91C1C'}}>48</span><span style={{'fontSize': '13px', 'color': '#475569'}}>$1,240 on non-converting terms and segments</span></div>

<div className="score-row" style={{'fontSize': '14px'}}><span style={{'fontWeight': '600'}}>Keywords &amp; match types</span><div className="bar"><span style={{'width': '56%', 'background': '#F59E0B'}}></span></div><span style={{'fontWeight': '700', 'textAlign': 'right', 'color': '#B45309'}}>56</span><span style={{'fontSize': '13px', 'color': '#475569'}}>3 broad keywords over 3× target CPA</span></div>

<div className="score-row" style={{'fontSize': '14px'}}><span style={{'fontWeight': '600'}}>Search terms &amp; negatives</span><div className="bar"><span style={{'width': '44%', 'background': '#EF4444'}}></span></div><span style={{'fontWeight': '700', 'textAlign': 'right', 'color': '#B91C1C'}}>44</span><span style={{'fontSize': '13px', 'color': '#475569'}}>No shared negative list on 2 campaigns</span></div>

<div className="score-row" style={{'fontSize': '14px'}}><span style={{'fontWeight': '600'}}>Bidding &amp; budgets</span><div className="bar"><span style={{'width': '72%', 'background': '#F59E0B'}}></span></div><span style={{'fontWeight': '700', 'textAlign': 'right', 'color': '#B45309'}}>72</span><span style={{'fontSize': '13px', 'color': '#475569'}}>Best campaign limited by budget</span></div>

<div className="score-row" style={{'fontSize': '14px'}}><span style={{'fontWeight': '600'}}>Ads &amp; assets</span><div className="bar"><span style={{'width': '64%', 'background': '#F59E0B'}}></span></div><span style={{'fontWeight': '700', 'textAlign': 'right', 'color': '#B45309'}}>64</span><span style={{'fontSize': '13px', 'color': '#475569'}}>Sitelinks and callouts missing on 2 campaigns</span></div>

<div className="score-row" style={{'fontSize': '14px'}}><span style={{'fontWeight': '600'}}>Targeting</span><div className="bar"><span style={{'width': '70%', 'background': '#F59E0B'}}></span></div><span style={{'fontWeight': '700', 'textAlign': 'right', 'color': '#B45309'}}>70</span><span style={{'fontSize': '13px', 'color': '#475569'}}>Locations of interest on; tablets underperform</span></div>

<div className="score-row" style={{'fontSize': '14px'}}><span style={{'fontWeight': '600'}}>Landing pages</span><div className="bar"><span style={{'width': '85%', 'background': '#16A34A'}}></span></div><span style={{'fontWeight': '700', 'textAlign': 'right', 'color': '#15803D'}}>85</span><span style={{'fontSize': '13px', 'color': '#475569'}}>All final URLs load; 1 slow page</span></div>

</div>

<div className="card" style={{'padding': '0', 'overflowX': 'auto'}}>
<div style={{'padding': '18px 20px 6px'}}><span style={{'fontSize': '18px', 'fontWeight': '700'}}>Top issues to fix first</span></div>
<table className="tbl"><thead><tr><th>Priority</th><th>Issue</th><th>Evidence</th><th>Estimated impact</th></tr></thead><tbody>
<tr><td><span className="chip" style={{'background': '#FEF2F2', 'color': '#B91C1C'}}>High</span></td><td style={{'fontWeight': '600'}}>Broad keyword “roof company” far over target</td><td>$612 cost, 4 leads, $153 per lead (3.4× campaign)</td><td>Save ~$450/mo</td></tr>
<tr><td><span className="chip" style={{'background': '#FEF2F2', 'color': '#B91C1C'}}>High</span></td><td style={{'fontWeight': '600'}}>42 irrelevant search terms with no negatives</td><td>“jobs”, “diy”, “free” themes: $860 with 0 leads</td><td>Save ~$310/mo</td></tr>
<tr><td><span className="chip" style={{'background': '#FEF2F2', 'color': '#B91C1C'}}>High</span></td><td style={{'fontWeight': '600'}}>Best campaign limited by budget</td><td>Roof repair: $31.80 per lead, 96% of budget spent</td><td>+~25 leads/mo</td></tr>
<tr><td><span className="chip" style={{'background': '#FEF2F2', 'color': '#B91C1C'}}>High</span></td><td style={{'fontWeight': '600'}}>Locations of interest switched on</td><td>Out-of-area searchers cost 38% more per lead</td><td>Save ~$140/mo</td></tr>
<tr><td><span className="chip" style={{'background': '#FFFBEB', 'color': '#B45309'}}>Medium</span></td><td style={{'fontWeight': '600'}}>Tablet cost per lead 2.3× average</td><td>$104 per lead on tablets vs $45 target</td><td>Save ~$120/mo</td></tr>
<tr><td><span className="chip" style={{'background': '#F1F5F9', 'color': '#334155'}}>Low</span></td><td style={{'fontWeight': '600'}}>Two campaigns missing sitelinks and callouts</td><td>Lower ad visibility and click-through rate</td><td>CTR uplift</td></tr>
</tbody></table>
</div>

<div className="card" style={{'display': 'flex', 'flexWrap': 'wrap', 'justifyContent': 'space-between', 'alignItems': 'center', 'gap': '18px', 'background': '#0F172A', 'borderColor': '#0F172A', 'padding': '32px'}}>
<div style={{'display': 'flex', 'flexDirection': 'column', 'gap': '8px', 'maxWidth': '620px'}}><span style={{'fontFamily': '\'Space Grotesk\', Inter, sans-serif', 'fontSize': '26px', 'fontWeight': '700', 'color': '#FFFFFF'}}>See this report for your own account</span><span style={{'fontSize': '15px', 'color': '#CBD5E1', 'lineHeight': '1.5'}}>Connect Google Ads read-only. Your audit is ready in about two minutes, and every issue comes with step-by-step fixes.</span></div>
<a href="/signup/" className="btn">Connect Google Ads, free</a>
</div>
</div>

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
