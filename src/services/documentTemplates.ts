/** Common draft templates. They are starting points with placeholders, not legal advice. */

export interface DocumentTemplate {
  id: string;
  name: string;
  description: string;
  title: string;
  body: string;
}

export const DOCUMENT_TEMPLATES: DocumentTemplate[] = [
  {
    id: 'demand-letter',
    name: 'Demand letter',
    description: 'A letter that states the facts, asks for payment or action and sets a deadline.',
    title: 'Demand Letter',
    body: `[Date]

To: [Recipient name and address]

Subject: Demand for [payment / action] — [reference or matter name]

Dear [Recipient name],

I write about [short description of the matter]. The facts are:
1. [Fact with date and source]
2. [Fact with date and source]

Under [contract, law or agreement], you must [duty].

I demand that you [payment amount / action] by [deadline date]. If I do not receive it by that date, I may take further steps, including [legal action / claim].

Keep all documents about this matter.

Yours sincerely,
[Your name]
[Address, phone, email]

Note: This template is a starting point. Check the law, the facts and the wording before you send it.`,
  },
  {
    id: 'legal-notice',
    name: 'Legal notice',
    description: 'A formal notice before a claim, with the facts, the demand and the time to reply.',
    title: 'Legal Notice',
    body: `LEGAL NOTICE

From: [Your name and address]
To: [Recipient name and address]
Date: [Date]
Matter: [Matter name or reference]

1. I am [your name], [role or relationship to the matter].
2. The facts are as follows:
   a. [Fact with date and source]
   b. [Fact with date and source]
3. You have [failed to / acted in a way that] [describe the act or omission].
4. This notice asks you to [demand: pay, stop, deliver, correct] within [number] days from the date you receive this notice.
5. If you do not comply, I will [next step, for example start proceedings] without more notice.
6. Keep this notice and all documents about this matter.

Signed: [Your name]

Note: This template is a starting point. Check the law, the facts and the time limits before you send it.`,
  },
  {
    id: 'simple-agreement',
    name: 'Simple agreement',
    description: 'A short agreement between two parties with scope, payment, term and signatures.',
    title: 'Simple Agreement',
    body: `SIMPLE AGREEMENT

This agreement is made on [date] between:
1. [Party A name and address] ("Party A")
2. [Party B name and address] ("Party B")

1. Scope. Party B will [describe the work or service] as described in Schedule 1.
2. Payment. Party A will pay [amount and currency] on [payment terms].
3. Term. This agreement starts on [start date] and ends on [end date].
4. Duties. Each party will act in good faith and keep the other party's private information confidential.
5. End. Either party may end this agreement by [number] days' written notice. Payment for work done before the end date is still due.
6. Disputes. The parties will first try to settle a dispute by discussion. If that fails, [venue / method].
7. Law. This agreement is governed by the law of [place].

Signed by Party A: ____________________  Date: __________
Signed by Party B: ____________________  Date: __________

Note: This template is a starting point. Check the law and the terms before you sign.`,
  },
  {
    id: 'affidavit',
    name: 'Affidavit or sworn statement',
    description: 'A statement of facts in numbered paragraphs for the maker to sign under oath.',
    title: 'Affidavit',
    body: `AFFIDAVIT OF [FULL NAME]

IN THE MATTER OF: [matter name]
Court or authority: [name, if any]
Case number: [number, if any]

I, [full name], of [address], state as follows:
1. I am the [role, for example claimant, defendant or witness] in this matter. I make this statement from my own knowledge, except where I say otherwise.
2. On [date], [fact]. My source is [document / what I saw or heard].
3. On [date], [fact]. My source is [document / what I saw or heard].
4. [Add more numbered facts with dates and sources.]

I declare that the facts in this statement are true to the best of my knowledge and belief.

Signed: ____________________  Date: __________

Note: This template is a starting point. A witness statement must be in the witness's own words. Check the form that your court requires.`,
  },
];

export const getDocumentTemplate = (query: string): DocumentTemplate | null => {
  const term = String(query ?? '').trim().toLowerCase();
  if (!term) return null;
  return (
    DOCUMENT_TEMPLATES.find((template) => template.id === term) ||
    DOCUMENT_TEMPLATES.find((template) => template.name.toLowerCase() === term) ||
    DOCUMENT_TEMPLATES.find((template) => template.name.toLowerCase().includes(term) || template.id.includes(term)) ||
    null
  );
};
