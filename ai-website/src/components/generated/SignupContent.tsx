const styles = '\nbody{margin:0} a{color:#2563EB;text-decoration:none} a:hover{color:#1D4ED8} input,button{font-family:inherit}\n.fld{display:flex;flex-direction:column;gap:6px;font-size:13px;font-weight:600;color:#334155}\n.inp{border:1px solid #CBD5E1;border-radius:10px;padding:12px 14px;font-size:14px;background:#fff;box-sizing:border-box;width:100%}\n.btn{display:flex;align-items:center;justify-content:center;gap:10px;min-height:48px;border-radius:10px;background:#2563EB;color:#fff;font-weight:600;font-size:15px;border:1px solid #2563EB;cursor:pointer;width:100%}\n.btn2{display:flex;align-items:center;justify-content:center;gap:10px;min-height:48px;border-radius:10px;background:#fff;color:#0F172A;font-weight:600;font-size:15px;border:1px solid #CBD5E1;cursor:pointer;width:100%}\n\n@media (max-width: 760px){[style*="grid-template-columns: repeat"]{grid-template-columns:1fr !important} h1{font-size:34px !important} .h2{font-size:28px !important} header nav{display:none !important}}\n.xpertppc-brand-mark{display:block;width:32px;height:32px;object-fit:cover;border-radius:8px}\n.ai-badge{display:inline-flex;align-items:center;min-height:22px;padding:0 7px;border-radius:999px;background:#DBEAFE;color:#1D4ED8;font-size:11px;font-weight:700}\nheader{position:sticky;top:0;z-index:20;background:rgba(255,255,255,.96)}\n@media(max-width:760px){header nav{display:none !important}[style*="grid-template-columns: repeat"]{grid-template-columns:1fr !important}h1{font-size:34px !important}.h2{font-size:28px !important}header>div,header .wrap{align-items:flex-start !important}header>div>div:last-child,header .wrap>div:last-child{width:100%}header .btn,header .btn2{flex:1}}\n@keyframes xpertppc-reveal{from{opacity:0;transform:translateY(16px)}to{opacity:1;transform:none}}@media(prefers-reduced-motion:no-preference){html{scroll-behavior:smooth}section,.card{animation:xpertppc-reveal .55s ease both;animation-timeline:view();animation-range:entry 0% cover 18%}.btn:hover,.btn2:hover,.card:hover{transform:translateY(-2px);box-shadow:0 10px 24px rgba(15,23,42,.08)}}\n@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none !important;transition:none !important}}\n';
export function SignupContent(){return (<><style dangerouslySetInnerHTML={{__html: styles}} />
<div style={{'minHeight': '100vh', 'display': 'flex', 'flexWrap': 'wrap', 'fontFamily': 'Inter, system-ui, sans-serif', 'color': '#0F172A', 'background': '#FFFFFF'}}>

<div style={{'flex': '1 1 420px', 'display': 'flex', 'flexDirection': 'column', 'padding': '28px 40px', 'boxSizing': 'border-box'}}>
<a href="/" style={{'display': 'flex', 'alignItems': 'center', 'gap': '9px', 'color': '#0F172A'}}><img className="xpertppc-brand-mark" src="/brand/logo.png" alt="XpertPPC" width="32" height="32" /><span style={{'fontFamily': '\'Space Grotesk\', Inter, sans-serif', 'fontWeight': '700', 'fontSize': '19px'}}>XPERTPPC</span><span className="ai-badge">AI</span></a>
<div style={{'flex': '1', 'display': 'flex', 'alignItems': 'center', 'justifyContent': 'center', 'padding': '40px 0'}}>
<div style={{'width': '100%', 'maxWidth': '400px', 'display': 'flex', 'flexDirection': 'column', 'gap': '18px'}}>
<div role="tablist" aria-label="Account" style={{'display': 'flex', 'gap': '4px', 'background': '#F1F5F9', 'padding': '4px', 'borderRadius': '10px'}}>
<a href="/login/" role="tab" style={{'display': 'flex', 'alignItems': 'center', 'justifyContent': 'center', 'textDecoration': 'none', 'flex': '1', 'minHeight': '40px', 'borderRadius': '8px', 'border': '0', 'fontSize': '14px', 'fontWeight': '600', 'cursor': 'pointer', 'background': 'transparent', 'color': '#475569'}}>Log in</a>
<a href="/signup/" role="tab" style={{'display': 'flex', 'alignItems': 'center', 'justifyContent': 'center', 'textDecoration': 'none', 'flex': '1', 'minHeight': '40px', 'borderRadius': '8px', 'border': '0', 'fontSize': '14px', 'fontWeight': '600', 'cursor': 'pointer', 'background': '#FFFFFF', 'color': '#0F172A', 'boxShadow': '0 1px 2px rgba(0,0,0,0.08)'}}>Sign up</a>
</div>

<h1 style={{'margin': '0', 'fontFamily': '\'Space Grotesk\', Inter, sans-serif', 'fontSize': '30px', 'fontWeight': '700'}}>Start your free Google Ads audit</h1>
<p style={{'margin': '0', 'fontSize': '15px', 'color': '#475569', 'lineHeight': '1.5'}}>Create an account, connect Google Ads read-only, and see your score in minutes.</p>


<button type="button" className="btn2"><svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><circle cx="9" cy="9" r="7" fill="none" stroke="#2563EB" strokeWidth="2.4"></circle></svg>Continue with Google</button>
<div style={{'display': 'flex', 'alignItems': 'center', 'gap': '12px', 'color': '#94A3B8', 'fontSize': '13px'}}><span style={{'flex': '1', 'height': '1px', 'background': '#E2E8F0'}}></span>or with email<span style={{'flex': '1', 'height': '1px', 'background': '#E2E8F0'}}></span></div>
<label className="fld">Full name<input className="inp" placeholder="Your name" /></label>
<label className="fld">Work email<input className="inp" type="email" placeholder="you@company.com" /></label>
<label className="fld"><span style={{'display': 'flex', 'justifyContent': 'space-between'}}>Password</span><input className="inp" type="password" placeholder="At least 8 characters" /></label>
<label style={{'display': 'flex', 'gap': '10px', 'alignItems': 'flex-start', 'fontSize': '13px', 'color': '#475569', 'lineHeight': '1.5'}}><input type="checkbox" style={{'marginTop': '3px', 'width': '18px', 'height': '18px'}} />I agree to the <a href="/terms/">Terms of service</a> and <a href="/privacy/">Privacy policy</a>.</label>
<a href="https://app.xpertppc.ai/" className="btn">Create account</a>
<p style={{'margin': '0', 'fontSize': '13px', 'color': '#64748B', 'textAlign': 'center'}}>Read-only access to Google Ads. We never change your campaigns.</p>
</div>
</div>
<div style={{'display': 'flex', 'gap': '18px', 'fontSize': '13px', 'color': '#64748B'}}><a href="/privacy/" style={{'color': '#64748B'}}>Privacy</a><a href="/terms/" style={{'color': '#64748B'}}>Terms</a><span>© 2026 XpertPPC</span></div>
</div>

<div style={{'flex': '1 1 420px', 'background': '#0F172A', 'color': '#E2E8F0', 'padding': '56px 48px', 'boxSizing': 'border-box', 'display': 'flex', 'flexDirection': 'column', 'justifyContent': 'center', 'gap': '28px'}}>
<span style={{'fontSize': '12px', 'fontWeight': '700', 'letterSpacing': '0.08em', 'color': '#93C5FD'}}>WHAT YOU GET</span>
<h2 style={{'margin': '0', 'fontFamily': '\'Space Grotesk\', Inter, sans-serif', 'fontSize': '34px', 'lineHeight': '1.15', 'color': '#FFFFFF', 'maxWidth': '460px'}}>A senior PPC manager's checklist, run on every account, every day</h2>
<div style={{'display': 'flex', 'flexDirection': 'column', 'gap': '16px', 'maxWidth': '460px', 'fontSize': '15px', 'lineHeight': '1.55'}}>
<div style={{'display': 'flex', 'gap': '12px'}}><span style={{'color': '#34D399', 'fontWeight': '700'}}>✓</span><span>0–100 audit score across 8 areas of your Google Ads account</span></div>
<div style={{'display': 'flex', 'gap': '12px'}}><span style={{'color': '#34D399', 'fontWeight': '700'}}>✓</span><span>Wasted-spend estimate and a fix list sorted by impact</span></div>
<div style={{'display': 'flex', 'gap': '12px'}}><span style={{'color': '#34D399', 'fontWeight': '700'}}>✓</span><span>All MCC accounts in green, yellow and red with date comparison</span></div>
<div style={{'display': 'flex', 'gap': '12px'}}><span style={{'color': '#34D399', 'fontWeight': '700'}}>✓</span><span>Same-day alerts and weekly client reports</span></div>
</div>
<div style={{'border': '1px solid #1F2A44', 'background': '#111A2E', 'borderRadius': '14px', 'padding': '20px', 'maxWidth': '460px', 'display': 'flex', 'gap': '24px'}}>
<div><div style={{'fontFamily': '\'Space Grotesk\', Inter, sans-serif', 'fontSize': '26px', 'fontWeight': '700', 'color': '#FFFFFF'}}>20+ yrs</div><div style={{'fontSize': '12px'}}>PPC experience</div></div>
<div><div style={{'fontFamily': '\'Space Grotesk\', Inter, sans-serif', 'fontSize': '26px', 'fontWeight': '700', 'color': '#FFFFFF'}}>300+</div><div style={{'fontSize': '12px'}}>businesses served</div></div>
<div><div style={{'fontFamily': '\'Space Grotesk\', Inter, sans-serif', 'fontSize': '26px', 'fontWeight': '700', 'color': '#FFFFFF'}}>22</div><div style={{'fontSize': '12px'}}>audit rules</div></div>
</div>
</div>

</div>
</>);}
