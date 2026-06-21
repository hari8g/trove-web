import { removeAnsiEscapeCodes } from './string-utils.js';
import { SERVER_READY_OUTPUT_PATTERN } from './prompts.js';

const LOCALHOST_URL_PATTERN =
  /https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(?::\d+)?(?:\/[^\s"'<>]*)?/gi;
const LOCALHOST_HOST_PORT_PATTERN = /(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0):(\d{2,5})/gi;

/** Extract a localhost preview URL from terminal output or curl-style commands. */
export const extractPreviewUrl = (text: string, command?: string): string | undefined => {
  const plain = removeAnsiEscapeCodes(text);

  const fromCommand = command?.match(
    /(?:curl|wget|httpie|httpx)\s+['"]?(https?:\/\/[^\s'"]+|localhost[^\s'"]*)/i,
  )?.[1];
  if (fromCommand) {
    if (fromCommand.startsWith('http')) return fromCommand.replace(/['"]$/, '');
    if (/^localhost/i.test(fromCommand)) return `http://${fromCommand.replace(/['"]$/, '')}`;
  }

  const urlMatches = plain.match(LOCALHOST_URL_PATTERN);
  if (urlMatches?.length) {
    return urlMatches[urlMatches.length - 1]!.replace(/['",;)]+$/, '');
  }

  if (SERVER_READY_OUTPUT_PATTERN.test(plain)) {
    const ports = [...plain.matchAll(LOCALHOST_HOST_PORT_PATTERN)];
    if (ports.length) {
      return `http://localhost:${ports[ports.length - 1]![1]}`;
    }
  }

  const ports = [...plain.matchAll(LOCALHOST_HOST_PORT_PATTERN)];
  if (ports.length) {
    return `http://localhost:${ports[ports.length - 1]![1]}`;
  }

  return undefined;
};
