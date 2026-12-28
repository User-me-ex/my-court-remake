import React from 'react';

const LINK_RE = /\[([^\]\n]+)\]\(((?:https?:\/\/|www\.)[^\s)]+)\)|<((?:https?:\/\/|www\.)[^\s>]+)>|((?:https?:\/\/|www\.)[^\s<>"'`]+)/gi;

const trimUrlTail = (raw: string): [string, string] => {
  let url = raw;
  let tail = '';
  while (url.length > 0) {
    const ch = url[url.length - 1];
    if ('.,;:!?'.includes(ch)) {
      tail = ch + tail;
      url = url.slice(0, -1);
      continue;
    }
    if (ch === ')' || ch === ']' || ch === '}') {
      const open = ch === ')' ? '(' : ch === ']' ? '[' : '{';
      const opens = (url.match(new RegExp(`\\${open}`, 'g')) || []).length;
      const closes = (url.match(new RegExp(`\\${ch}`, 'g')) || []).length;
      if (closes > opens) {
        tail = ch + tail;
        url = url.slice(0, -1);
        continue;
      }
    }
    break;
  }
  return [url, tail];
};

const linkClass =
  'text-primary-600 dark:text-primary-400 underline underline-offset-2 hover:text-primary-700 dark:hover:text-primary-300 break-all';

export const linkifyText = (text: string): React.ReactNode[] => {
  const nodes: React.ReactNode[] = [];
  const re = new RegExp(LINK_RE.source, LINK_RE.flags);
  let lastIndex = 0;
  let linkKey = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) {
    if (match.index > lastIndex) nodes.push(text.slice(lastIndex, match.index));
    if (match[1] && match[2]) {
      const label = match[1];
      const url = /^www\./i.test(match[2]) ? `https://${match[2]}` : match[2];
      nodes.push(
        <a key={`link-${linkKey++}`} href={url} target="_blank" rel="noopener noreferrer" className={linkClass}>
          {label}
        </a>
      );
    } else {
      const raw = match[3] || match[4] || '';
      const [clean, tail] = trimUrlTail(raw);
      if (clean) {
        const url = /^www\./i.test(clean) ? `https://${clean}` : clean;
        nodes.push(
          <a key={`link-${linkKey++}`} href={url} target="_blank" rel="noopener noreferrer" className={linkClass}>
            {clean}
          </a>
        );
      }
      if (tail) nodes.push(tail);
    }
    lastIndex = re.lastIndex;
  }
  if (lastIndex < text.length) nodes.push(text.slice(lastIndex));
  return nodes;
};

export const LinkifiedText: React.FC<{ text: string }> = ({ text }) => <>{linkifyText(text)}</>;
