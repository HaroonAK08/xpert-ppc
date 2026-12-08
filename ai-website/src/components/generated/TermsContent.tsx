const styles = '\nbody{margin:0} a{color:#2563EB;text-decoration:none} a:hover{color:#1D4ED8;text-decoration:underline}\n.doc h2{margin:36px 0 10px;font-family:\'Space Grotesk\',Inter,sans-serif;font-size:22px;font-weight:700;color:#0F172A}\n.doc p,.doc li{font-size:15px;line-height:1.7;color:#334155} .doc p{margin:0 0 12px} .doc ul{margin:0 0 12px;padding-left:22px}\n.ph{background:#FEF3C7;color:#92400E;padding:0 4px;border-radius:4px;font-weight:600}\n\n@media (max-width: 760px){[style*="grid-template-columns: repeat"]{grid-template-columns:1fr !important} h1{font-size:34px !important} .h2{font-size:28px !important} header nav{display:none !important}}\n.xpertppc-brand-mark{display:block;width:32px;height:32px;object-fit:cover;border-radius:8px}\n.ai-badge{display:inline-flex;align-items:center;min-height:22px;padding:0 7px;border-radius:999px;background:#DBEAFE;color:#1D4ED8;font-size:11px;font-weight:700}\nheader{position:sticky;top:0;z-index:20;background:rgba(255,255,255,.96)}\n@media(max-width:760px){header nav{display:none !important}[style*="grid-template-columns: repeat"]{grid-template-columns:1fr !important}h1{font-size:34px !important}.h2{font-size:28px !important}header>div,header .wrap{align-items:flex-start !important}header>div>div:last-child,header .wrap>div:last-child{width:100%}header .btn,header .btn2{flex:1}}\n@keyframes xpertppc-reveal{from{opacity:0;transform:translateY(16px)}to{opacity:1;transform:none}}@media(prefers-reduced-motion:no-preference){html{scroll-behavior:smooth}section,.card{animation:xpertppc-reveal .55s ease both;animation-timeline:view();animation-range:entry 0% cover 18%}.btn:hover,.btn2:hover,.card:hover{transform:translateY(-2px);box-shadow:0 10px 24px rgba(15,23,42,.08)}}\n@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none !important;transition:none !important}}\n';
export function TermsContent(){return (<><style dangerouslySetInnerHTML={{__html: styles}} />
<div style={{'background': '#FFFFFF', 'fontFamily': 'Inter, system-ui, sans-serif', 'color': '#0F172A'}}>
<header style={{'borderBottom': '1px solid #E2E8F0'}}>
<div style={{'maxWidth': '1100px', 'margin': '0 auto', 'padding': '16px 28px', 'display': 'flex', 'justifyContent': 'space-between', 'alignItems': 'center', 'gap': '16px', 'boxSizing': 'border-box'}}>
<a href="/" style={{'display': 'flex', 'alignItems': 'center', 'gap': '9px', 'color': '#0F172A', 'textDecoration': 'none'}}><img className="xpertppc-brand-mark" src="/brand/logo.png" alt="XpertPPC" width="32" height="32" /><span style={{'fontFamily': '\'Space Grotesk\', Inter, sans-serif', 'fontWeight': '700', 'fontSize': '19px'}}>XPERTPPC</span><span className="ai-badge">AI</span></a>
<nav aria-label="Legal" style={{'display': 'flex', 'gap': '20px', 'fontSize': '14px', 'fontWeight': '500'}}><a href="/privacy/" style={{'color': '#475569'}}>Privacy</a><a href="/terms/" style={{'color': '#0F172A'}}>Terms</a></nav>
</div>
</header>
<main className="doc" style={{'maxWidth': '760px', 'margin': '0 auto', 'padding': '56px 28px 80px', 'boxSizing': 'border-box'}}>
<h1 style={{'margin': '0 0 8px', 'fontFamily': '\'Space Grotesk\', Inter, sans-serif', 'fontSize': '40px', 'fontWeight': '700'}}>Terms of service</h1>
<p style={{'color': '#64748B'}}>Last updated: <span className="ph">[DATE]</span></p>
<p>These terms govern your use of XPERTPPC AI (the “Service”), operated by <span className="ph">[COMPANY LEGAL NAME]</span>. By creating an account or using the Service you agree to them.</p>

<h2>1. The Service</h2>
<p>XPERTPPC AI analyses Google Ads accounts you connect and provides audit scores, dashboards, recommendations, alerts and reports. Access to Google Ads is read-only: the Service does not make changes to your campaigns. You decide which recommendations to apply and apply them yourself.</p>

<h2>2. Your account</h2>
<ul>
<li>You must be at least 18 and authorised to act for the business you register.</li>
<li>You are responsible for keeping your login details secure and for activity under your account.</li>
<li>You may only connect Google Ads accounts you own or have permission to access.</li>
</ul>

<h2>3. Plans, billing and cancellation</h2>
<p>Paid plans are billed monthly in advance at the prices shown on our pricing page. Each plan includes a set number of accounts and a monthly ad spend limit, measured as the total spend of all connected accounts. If you go over a limit, we will ask you to upgrade. You can cancel at any time; access continues until the end of the paid period. <span className="ph">[REFUND POLICY]</span>. <span className="ph">[FREE TRIAL LENGTH AND TERMS]</span>.</p>

<h2>4. Acceptable use</h2>
<p>You agree not to misuse the Service, including by reverse engineering it, reselling access without our written agreement, interfering with its security, or using it in breach of Google’s policies or any law.</p>

<h2>5. Google Ads and third-party services</h2>
<p>The Service relies on the Google Ads API and is subject to Google’s terms and policies. Google Ads is a trademark of Google LLC; XPERTPPC AI is not affiliated with or endorsed by Google. If Google changes or limits API access, features may change.</p>

<h2>6. Recommendations and results</h2>
<p>Recommendations, estimates and scores are based on your account data and our rules. They are guidance, not guarantees. Advertising results depend on many factors outside our control, and you remain responsible for changes you make to your accounts.</p>

<h2>7. Your data</h2>
<p>You own your data. You give us permission to process it only to provide the Service, as described in our <a href="/privacy/">Privacy policy</a>.</p>

<h2>8. Disclaimer and limitation of liability</h2>
<p>The Service is provided “as is” to the extent the law allows. Our total liability for any claim is limited to the fees you paid us in the 12 months before the claim. We are not liable for indirect or consequential losses, including lost profits or ad spend.</p>

<h2>9. Suspension and termination</h2>
<p>We may suspend or close accounts that breach these terms. You may close your account at any time from Settings. On closure, your data is deleted as described in the Privacy policy.</p>

<h2>10. Governing law</h2>
<p>These terms are governed by the laws of <span className="ph">[JURISDICTION]</span>, and disputes will be handled by its courts.</p>

<h2>11. Changes</h2>
<p>We may update these terms. For material changes we will give account holders at least 14 days’ notice by email or in the app.</p>

<h2>12. Contact</h2>
<p><span className="ph">[COMPANY LEGAL NAME]</span>, <span className="ph">[ADDRESS]</span>, Lahore, Pakistan. Email: <span className="ph">[SUPPORT EMAIL]</span>.</p>
</main>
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
