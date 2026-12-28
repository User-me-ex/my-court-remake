import React from 'react';
import type { EditorFileData } from '../../services/documentLibrary';
import { EvidencePane } from './EvidencePane';
import { UploadedDocumentPane } from './UploadedDocumentPane';

const PageEditor = React.lazy(() => import('../PageEditor').then((module) => ({ default: module.PageEditor })));

interface EditorFilePaneViewProps {
  data: EditorFileData;
  onOpenFiles: () => void;
  onToggleFiles: () => void;
  filesOpen?: boolean;
  headerActions?: React.ReactNode;
  onChanged: () => void;
}

export const EditorFilePaneView: React.FC<EditorFilePaneViewProps> = ({
  data,
  onOpenFiles,
  onToggleFiles,
  filesOpen = false,
  headerActions,
  onChanged,
}) => {
  switch (data.kind) {
    case 'page':
      return (
        <PageEditor
          key={data.pageDoc.id}
          doc={data.pageDoc}
          onClose={onOpenFiles}
          onSaved={onChanged}
          embedded
          onOpenFiles={onToggleFiles}
          filesOpen={filesOpen}
          headerActions={headerActions}
        />
      );
    case 'uploaded':
      return <UploadedDocumentPane key={data.uploadedDoc.id} doc={data.uploadedDoc} onOpenFiles={onOpenFiles} headerActions={headerActions} />;
    case 'evidence':
      return <EvidencePane key={data.evidence.id} evidence={data.evidence} onOpenFiles={onOpenFiles} headerActions={headerActions} />;
    default:
      return null;
  }
};
