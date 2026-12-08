export const pageData = {
  tools: {
    'PPC Tools': {
      intro: 'Check how an ad account is performing and find the terms worth bidding on.',
      items: [
        {
          name: 'Google Ads Grader',
          desc: 'Upload a Google Ads report and see where spend, clicks, and conversions are going.',
          href: '/grader',
        },
        {
          name: 'Free Keyword Tool',
          desc: 'Turn a seed keyword into related terms for SEO and PPC.',
          href: '/keywords',
        },
        {
          name: 'Facebook Ads Grader',
          desc: 'Upload a Meta Ads report and compare campaigns, ad sets, and creatives.',
          href: '/facebook-advertising',
        },
      ],
    },
    'SEO Tools': {
      intro: 'See how a website is set up before spending more to send traffic to it.',
      items: [
        {
          name: 'Website Grader',
          desc: 'Check a site for the issues that keep it from ranking and converting.',
          href: '/website-grader',
        },
        { name: 'Content effort scorecard', desc: 'Counts the headings, images, author, date, and sources on a live page.', href: '/content-effort' },
        { name: 'Title tag grader', desc: 'Reads the live title and checks length and keyword placement.', href: '/title-grader' },
        { name: 'Topic coverage', desc: 'Shows which related searches the page never mentions.', href: '/fanout' },
      ],
    },
    'Marketing Calculators': {
      intro: 'Each one computes from the numbers you enter. None of them estimates a figure it was not given.',
      items: [
        { name: 'ROAS & ROI Calculator', desc: 'Separate revenue per dollar of ad spend from return after every cost.', href: '/roas-calculator' },
        { name: 'Ads viability', desc: 'The most a click can cost before the margin on a closed job is gone.', href: '/ads-viability' },
        { name: 'Email ROI', desc: 'Turn list size, open rate, click rate, and conversion rate into monthly and annual revenue.', href: '/email-roi' },
        { name: 'Referral ROI', desc: 'New customers, cost per acquisition, and value from a referral program.', href: '/referral-roi' },
        { name: 'Promotion tactic comparison', desc: 'Rank tactics by the revenue you expect back per dollar.', href: '/promotion-roi' },
        { name: 'Cross-channel frequency', desc: 'How often one person could see you across every channel.', href: '/frequency-cap' },
        { name: 'Local citation coverage', desc: 'The share of directories where your business is already listed.', href: '/citation-coverage' },
      ],
    },
    'Content Tools': {
      intro: 'Checks and plans built from what you type.',
      items: [
        { name: 'Ad Copy Generator', desc: 'Drafts platform-specific copy. Needs an AI provider configured on the server.', href: '/ad-generator' },
        { name: 'CTA generator', desc: 'Six calls to action from your offer and a tone.', href: '/cta-generator' },
        { name: 'Email subject line check', desc: 'Length and common spam-trigger words. It cannot predict an open rate.', href: '/subject-line' },
        { name: 'SWOT and TOWS', desc: 'Pairs your strengths, weaknesses, opportunities, and threats into four strategies.', href: '/swot' },
        { name: 'Social platform picker', desc: 'A starting platform from your goal, audience, and content.', href: '/platform-picker' },
        { name: 'Posting cadence', desc: 'Spreads the posts you can sustain across the week.', href: '/posting-cadence' },
        { name: 'Follower growth estimate', desc: 'Projects a follower count from a growth rate you supply.', href: '/follower-growth' },
        { name: 'UTM Link Builder', desc: 'Add campaign tracking to a URL without losing its existing parameters.', href: '/utm-builder' },
        { name: 'Local business schema', desc: 'Turns your business details into JSON-LD for the page head.', href: '/schema-generator' },
        { name: 'Email DNS check', desc: 'Looks up SPF, DKIM, and DMARC. It cannot see whether mail is junked.', href: '/email-dns' },
      ],
    },
  },
} as const;
