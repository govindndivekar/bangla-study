export interface SharedPassage {
  text: string;
  url?: string;
  title?: string;
}

const URL_PATTERN = /https?:\/\/\S+/g;

/**
 * Android leaves the url field empty and puts links in the text, and Chrome wraps shared
 * selections in quotes with a link to the highlight. This separates the passage from all of that.
 */
export function parseShared(input: { title?: string | null; text?: string | null; url?: string | null }): SharedPassage | null {
  const combined = [input.text, input.url].filter(Boolean).join('\n');
  const links = combined.match(URL_PATTERN) ?? [];
  const text = (input.text ?? '')
    .replace(URL_PATTERN, ' ')
    .trim()
    .replace(/^["“”'‘’]+|["“”'‘’]+$/g, '')
    .trim();

  const passage = text || (input.title ?? '').trim();
  if (!passage) return null;

  const url = links[0]?.split('#')[0];
  const title = text && input.title?.trim() ? input.title.trim() : undefined;
  return { text: passage, ...(url && { url }), ...(title && { title }) };
}
