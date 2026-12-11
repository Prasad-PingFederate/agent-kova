export type TtsVoiceName = 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr';

export const TTS_VOICES: Array<{ id: TtsVoiceName; label: string; character: string }> = [
  { id: 'Kore', label: 'Kore', character: 'Warm, articulate narrator' },
  { id: 'Puck', label: 'Puck', character: 'Bright, energetic host' },
  { id: 'Charon', label: 'Charon', character: 'Calm, authoritative analyst' },
  { id: 'Fenrir', label: 'Fenrir', character: 'Deep, grounded storyteller' },
  { id: 'Zephyr', label: 'Zephyr', character: 'Clear, friendly guide' },
];

export interface PodcastTurn {
  speaker: 'Alex' | 'Sam';
  text: string;
}

/**
 * Strips potentially unsafe script tags, foreignObject elements, javascript: URLs,
 * and inline event handlers from LLM-generated SVG markup before inline rendering.
 */
export function sanitizeSvgMarkup(raw: string): string {
  const match = raw.match(/<svg[\s\S]*?<\/svg>/i);
  if (!match) return '';
  let svg = match[0];

  svg = svg
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(?:href|xlink:href)\s*=\s*(?:"\s*javascript:[^"]*"|'\s*javascript:[^']*')/gi, '');

  if (!/\bxmlns\s*=/.test(svg)) {
    svg = svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  return svg.trim();
}

/**
 * Parses dual-speaker screenplay lines into structured turns for `gemini-3.8-flash-tts`.
 */
export function parsePodcastScript(rawScript: string): PodcastTurn[] {
  const lines = rawScript
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const turns: PodcastTurn[] = [];
  for (const line of lines) {
    const speakerMatch = line.match(/^(Alex|Sam|Host|Guest)\s*:\s*(.+)$/i);
    if (speakerMatch) {
      const who = speakerMatch[1].toLowerCase();
      const speaker: 'Alex' | 'Sam' = who === 'sam' || who === 'guest' ? 'Sam' : 'Alex';
      turns.push({ speaker, text: speakerMatch[2].trim().slice(0, 1200) });
    } else {
      const nextSpeaker: 'Alex' | 'Sam' = turns.length % 2 === 0 ? 'Alex' : 'Sam';
      turns.push({ speaker: nextSpeaker, text: line.slice(0, 1200) });
    }
    if (turns.length >= 14) break;
  }
  return turns;
}
