
import { RawToolParamsObj } from '@trove/shared-types';

export type FileReadRecord = {
	count: number;
	ranges: string[];
	totalFileLen?: number;
};

export const readFileUriKey = (filePath: string): string => {
	return filePath.toLowerCase();
};

export const formatReadFileRange = (startLine: number | null | undefined, endLine: number | null | undefined): string => {
	if (startLine == null && endLine == null) {
		return 'full file';
	}
	const start = startLine ?? 1;
	const end = endLine == null ? 'end' : String(endLine);
	return `lines ${start}-${end}`;
};

export const extractReadFileUriFromRawParams = (rawParams: RawToolParamsObj): string | undefined => {
	const p = rawParams.path ?? rawParams.uri;
	if (!p || typeof p !== 'string') {
		return undefined;
	}
	return readFileUriKey(p);
};

export const trackFileRead = (
	fileReads: Map<string, FileReadRecord>,
	filePath: string,
	startLine: number | null | undefined,
	endLine: number | null | undefined,
	totalFileLen?: number,
): void => {
	const key = readFileUriKey(filePath);
	const range = formatReadFileRange(startLine, endLine);
	const prev = fileReads.get(key) ?? { count: 0, ranges: [] };
	prev.count += 1;
	if (!prev.ranges.includes(range)) {
		prev.ranges.push(range);
	}
	if (totalFileLen != null && totalFileLen > 0) {
		prev.totalFileLen = Math.max(prev.totalFileLen ?? 0, totalFileLen);
	}
	fileReads.set(key, prev);
};

export const recordFileReadSize = (
	fileReads: Map<string, FileReadRecord>,
	filePath: string,
	totalFileLen: number,
): void => {
	if (!totalFileLen || totalFileLen <= 0) {
		return;
	}
	const key = readFileUriKey(filePath);
	const prev = fileReads.get(key);
	if (!prev) {
		return;
	}
	prev.totalFileLen = Math.max(prev.totalFileLen ?? 0, totalFileLen);
	fileReads.set(key, prev);
};

const isRangeCovered = (
	priorRanges: string[],
	startLine: number | null,
	endLine: number | null,
): boolean => {
	if (priorRanges.includes('full file')) {
		return true;
	}
	if (startLine === null && endLine === null) {
		return priorRanges.includes('full file');
	}

	const reqStart = startLine ?? 1;
	const reqEnd = endLine ?? Infinity;

	for (const range of priorRanges) {
		if (range === 'full file') {
			return true;
		}
		const m = range.match(/^lines (\d+)-(\w+)$/);
		if (!m) {
			continue;
		}
		const rStart = parseInt(m[1], 10);
		const rEnd = m[2] === 'end' ? Infinity : parseInt(m[2], 10);
		if (rStart <= reqStart && rEnd >= reqEnd) {
			return true;
		}
	}
	return false;
};

export const shouldSkipDuplicateFileRead = (
	fileReads: Map<string, FileReadRecord>,
	filePath: string,
	startLine: number | null,
	endLine: number | null,
): { skip: boolean; message?: string } => {
	const key = readFileUriKey(filePath);
	const record = fileReads.get(key);
	if (!record || record.count < 1) {
		return { skip: false };
	}

	if (!isRangeCovered(record.ranges, startLine, endLine)) {
		return { skip: false };
	}

	const requested = formatReadFileRange(startLine, endLine);
	const prior = record.ranges.join(', ');
	return {
		skip: true,
		message: [
			filePath,
			'```',
			`[read_file skipped — range already read]`,
			`Requested: ${requested}. Already have: ${prior}.`,
			`Use content already in the conversation instead of re-reading.`,
			'```',
		].join('\n'),
	};
};

export const buildRepeatFileReadHint = (fileReads: Map<string, FileReadRecord>): string => {
	const repeated = [...fileReads.entries()].filter(([, record]) => record.count >= 2);
	if (repeated.length === 0) {
		return '';
	}
	const files = repeated.map(([key]) => key.split(/[/\\]/).pop() ?? key).join(', ');
	return `\n\n<agent_hints>
You already read the same file(s) more than once this run (${files}). Use prior read results in the thread — do not call read_file again on paths you already have. Edit or answer with existing context.
</agent_hints>`;
};
