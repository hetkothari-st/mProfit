/** Reading a support email that arrived in the inbox: which ticket it belongs to, and what is new in it. */

/** The "[Support A1B2C3]" reference every support email carries in its subject. */
export function extractTicketRef(subject: string): string | null {
  const m = /\[Support\s+([A-Z0-9]{6})\]/i.exec(subject);
  return m ? m[1]!.toUpperCase() : null;
}

/**
 * Keep only what the sender just wrote: cut at the first sign of the quoted earlier message ("On ... wrote:",
 * "-----Original Message-----", an Outlook "From:/Sent:" block, a run of "> " lines). If nothing is left,
 * the whole text is returned rather than losing the message.
 */
export function stripQuotedReply(raw: string): string {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  let cut = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    const pair = `${line} ${(lines[i + 1] ?? '').trim()}`;
    if (
      /^on .{6,200}\bwrote:\s*$/i.test(line) ||
      /^on .{6,200}\bwrote:\s*$/i.test(pair) ||
      /^-{2,}\s*(original message|forwarded message)/i.test(line) ||
      /^_{8,}$/.test(line) ||
      (/^from:\s.+/i.test(line) && /^(sent|date):/i.test((lines[i + 1] ?? '').trim())) ||
      line.startsWith('>')
    ) {
      cut = i;
      break;
    }
  }
  const kept = lines.slice(0, cut).join('\n').trim();
  return kept || raw.replace(/\r\n?/g, '\n').trim();
}
