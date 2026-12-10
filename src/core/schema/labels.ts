import type { ReportType } from '../types';

export const TYPE_LABEL: Record<ReportType, string> = {
  pipeline: 'Pipeline',
  piperun: 'Piperun',
  pipepart: 'Pipe Part Length',
  instrument: 'Instrument',
  support: 'Piping Support',
  unknown: '未辨識',
};

/** Short names for xlsx sheet names (31 character limit). */
export const SHORT_LABEL: Record<ReportType, string> = {
  pipeline: 'Pipeline',
  piperun: 'Piperun',
  pipepart: 'PipePart',
  instrument: 'Instrument',
  support: 'Support',
  unknown: '未辨識',
};
