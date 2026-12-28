import React from 'react';
import type { EvidenceEntry } from '../../services/evidenceTools';
import { isImageMimeType } from '../../services/documentIngest';
import { EditorFilePane } from './EditorFilePane';

interface EvidencePaneProps {
  evidence: EvidenceEntry;
  onOpenFiles: () => void;
  headerActions?: React.ReactNode;
}

export const EvidencePane: React.FC<EvidencePaneProps> = ({ evidence, onOpenFiles, headerActions }) => {
  const dataUrl = evidence.previewUrl || (evidence.data ? `data:${evidence.mimeType};base64,${evidence.data}` : '');
  const isImage = isImageMimeType(evidence.mimeType);

  return (
    <EditorFilePane
      title={evidence.name}
      subtitle={`Attachment · from ${evidence.source}`}
      onOpenFiles={onOpenFiles}
      headerActions={headerActions}
    >
      {dataUrl && isImage ? (
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-black/90 p-4">
          <img src={dataUrl} alt={evidence.name} className="max-h-full max-w-full object-contain" />
        </div>
      ) : dataUrl ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <p className="text-sm font-semibold text-gray-700 dark:text-gray-200">This attachment is not an image preview.</p>
          <a
            href={dataUrl}
            download={evidence.name}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-lg bg-primary-600 px-3 py-2 text-xs font-bold text-white hover:bg-primary-700"
          >
            Open attachment
          </a>
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 place-items-center p-6 text-sm text-gray-500 dark:text-gray-400">
          This attachment is no longer available.
        </div>
      )}
    </EditorFilePane>
  );
};
