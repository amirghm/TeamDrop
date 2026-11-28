// What is said out loud: the text cleaned for speech, and streamed text cut into sentences. No imports, so it also runs in the tests.

/** What a spoken line may contain: no markdown, links, code or emoji; split into sentences; capped, so the credits last. */
export function spokenText(text: string, max = 700): string[] {
  const clean = String(text ?? '')
    .replace(/```[\s\S]*?```/g, ' ').replace(/`([^`]*)`/g, '$1')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/https?:\/\/\S+/g, ' ')
    .replace(/@(?=\p{L})/gu, '').replace(/[*_#>|~]+/g, ' ').replace(/^\s*[-•]\s+/gm, '')
    .replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
    .replace(/\s+/g, ' ').trim().slice(0, max);
  return clean ? clean.split(/(?<=[.!?…])\s+/).filter((x) => x.trim()) : [];
}


/** Take the complete sentences off the front of streamed text: [sentences, what is left]. Stops at the end of the spoken part (the first paragraph, or a code or metadata block). */
export function sentencesOf(buf: string, final = false): { done: string[]; rest: string; closed: boolean } {
  let text = buf, closed = false;
  const cut = text.search(/```|<td\b|\{\s*"(?:mood|options|balloon)|(?:^|\n)\s*(?:summary|remember|forget|access|options|mood|balloon)\s*:/i);
  if (cut >= 0) { text = text.slice(0, cut); closed = true; }
  const para = text.search(/\S[ \t]*\n[ \t]*\n/);                    // only the first paragraph is spoken: the rest is for reading
  if (para >= 0) { text = text.slice(0, para + 1); closed = true; }
  const done: string[] = []; let rest = text;
  for (let m = /^([\s\S]*?[.!?…]["')\]]?)\s+/.exec(rest); m; m = /^([\s\S]*?[.!?…]["')\]]?)\s+/.exec(rest)) { done.push(m[1]); rest = rest.slice(m[0].length); }   // an end mark counts once whitespace follows it
  if ((final || closed) && rest.trim()) { done.push(rest); rest = ''; }
  return { done, rest, closed };
}

