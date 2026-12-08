export const faqData = {
  grader: [
    [
      'What does the grader read?',
      ['The CSV you upload. It uses the campaign, impressions, clicks, cost, conversions, and conversion value columns when they are present, and it skips a totals row.'],
    ],
    [
      'Why are some numbers missing?',
      ['A metric is only shown when the file contains the columns needed to compute it. Quality Score and impression share are never estimated.'],
    ],
    [
      'Does this connect to my Google Ads account?',
      ['No. Export the campaign table from Google Ads and upload the file. Nothing is read from the account directly.'],
    ],
    [
      'What happens to the file?',
      ['It is processed in memory and not kept. The resulting report is stored for 30 days so it can be opened again, then deleted.'],
    ],
  ],
  facebook: [
    [
      'Which export should I upload?',
      ['The campaign table from Meta Ads Manager, saved as CSV. Include the campaign name, impressions, clicks, and amount spent.'],
    ],
    [
      'Why is reach or frequency blank?',
      ['Those columns were not in the file. The grader does not fill in metrics the export left out.'],
    ],
    [
      'Does this connect to my ad account?',
      ['No. The analysis uses only the file you upload.'],
    ],
  ],
  keywords: [
    [
      'Where do the suggestions come from?',
      ['Google search suggestions: the queries people start typing for your keyword. Each row is labeled with that source.'],
    ],
    [
      'Why is there no search volume or CPC?',
      ['This source does not provide them, so the tool does not estimate them. Volume and cost appear only when a data source actually returns them.'],
    ],
    [
      'What is a question keyword?',
      ['A suggestion that starts with how, what, why, where, when, which, or who. The rest are marked as related.'],
    ],
  ],
  website: [
    [
      'What gets checked?',
      ['The live page at the URL you enter: on-page content, performance, usability, security, links, social metadata, and AI-search readiness. Each issue includes what was found and how to fix it.'],
    ],
    [
      'Which addresses are refused?',
      ['Localhost, private network ranges, and link-local addresses. The checker only audits public sites.'],
    ],
    [
      'Is the score estimated?',
      ['No. The score, grade, and category results come from the audit of that URL. If the audit fails, no score is shown.'],
    ],
  ],
} as const;
