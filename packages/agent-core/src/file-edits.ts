import { readFile, writeFile } from 'fs/promises';
import { extractSearchReplaceBlocks } from '@trove/llm-gateway';
import { LARGE_FILE_EDIT_THRESHOLD_CHARS } from './agent-edit-hints.js';

const numLinesOfStr = (s: string): number => (s.match(/\n/g)?.length ?? 0) + (s.length > 0 ? 1 : 0);

const removeWhitespaceExceptNewlines = (s: string): string => s.replace(/[^\S\n]+/g, '');

const findTextInCode = (
  text: string,
  fileContents: string,
  canFallbackToRemoveWhitespace: boolean,
): readonly [number, number] | 'Not found' | 'Not unique' => {
  const returnAns = (contents: string, idx: number) => {
    const startLine = numLinesOfStr(contents.substring(0, idx + 1));
    const numLines = numLinesOfStr(text);
    const endLine = startLine + numLines - 1;
    return [startLine, endLine] as const;
  };

  let idx = fileContents.indexOf(text);
  if (idx !== -1) {
    return returnAns(fileContents, idx);
  }

  if (!canFallbackToRemoveWhitespace) {
    return 'Not found';
  }

  text = removeWhitespaceExceptNewlines(text);
  fileContents = removeWhitespaceExceptNewlines(fileContents);
  idx = fileContents.indexOf(text);
  if (idx === -1) return 'Not found';
  const lastIdx = fileContents.lastIndexOf(text);
  if (lastIdx !== idx) return 'Not unique';
  return returnAns(fileContents, idx);
};

export const applySearchReplaceBlocks = async (
  filePath: string,
  blocksStr: string,
): Promise<void> => {
  const blocks = extractSearchReplaceBlocks(blocksStr);
  if (blocks.length === 0) {
    throw new Error('No Search/Replace blocks were received!');
  }

  const modelStr = await readFile(filePath, 'utf8');
  const modelStrLines = modelStr.split('\n');

  const replacements: { origStart: number; origEnd: number; final: string }[] = [];
  for (const b of blocks) {
    const res = findTextInCode(b.orig, modelStr, true);
    if (typeof res === 'string') {
      const hint =
        modelStr.length <= LARGE_FILE_EDIT_THRESHOLD_CHARS
          ? ' For small files, use rewrite_file with the complete new contents instead.'
          : ' Ensure ORIGINAL matches the file exactly (including whitespace), or split into smaller SEARCH/REPLACE blocks.';
      throw new Error(`Could not find ORIGINAL block in file: ${res}.${hint}`);
    }
    let [startLine, endLine] = res;
    startLine -= 1;
    endLine -= 1;

    const origStart =
      (startLine !== 0 ? modelStrLines.slice(0, startLine).join('\n') + '\n' : '').length;
    const origEnd = modelStrLines.slice(0, endLine + 1).join('\n').length - 1;
    replacements.push({ origStart, origEnd, final: b.final });
  }

  replacements.sort((a, b) => a.origStart - b.origStart);
  for (let i = 1; i < replacements.length; i++) {
    if (replacements[i].origStart <= replacements[i - 1].origEnd) {
      throw new Error('Search/Replace blocks overlap');
    }
  }

  let newCode = modelStr;
  for (let i = replacements.length - 1; i >= 0; i--) {
    const { origStart, origEnd, final } = replacements[i];
    newCode = newCode.slice(0, origStart) + final + newCode.slice(origEnd + 1);
  }

  await writeFile(filePath, newCode, 'utf8');
};

export const rewriteFileContents = async (filePath: string, newContent: string): Promise<void> => {
  await writeFile(filePath, newContent, 'utf8');
};
