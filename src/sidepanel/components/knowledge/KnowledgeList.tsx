import { FileText, ExternalLink } from 'lucide-react';
import type { CrawledDocument } from '../../../storage/schemas';

interface KnowledgeListProps {
  documents: CrawledDocument[];
}

export function KnowledgeList({ documents }: KnowledgeListProps) {
  if (documents.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-8 text-center">
        <FileText size={32} className="text-text-muted mb-2" />
        <p className="text-xs text-text-secondary font-medium">No documents indexed</p>
        <p className="text-2xs text-text-muted mt-1">Enter a help site URL and click Crawl</p>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-border divide-y divide-border bg-surface-2 overflow-hidden">
      {documents.map((doc) => (
        <div
          key={doc.id}
          className="flex items-start gap-2 px-3 py-2.5"
        >
          <FileText size={14} className="text-text-muted flex-shrink-0 mt-0.5" aria-hidden="true" />
          <div className="flex-1 min-w-0">
            <p className="text-xs font-medium text-text-primary truncate leading-tight">
              {doc.title || 'Untitled'}
            </p>
            <p className="text-2xs text-text-muted truncate mt-0.5 font-mono">{doc.url}</p>
            <p className="text-2xs text-text-muted mt-0.5"><span className="font-mono">{doc.chunkCount}</span> chunks</p>
          </div>
          <a
            href={doc.url}
            target="_blank"
            rel="noreferrer"
            aria-label={`Open ${doc.title || doc.url} in a new tab`}
            className="p-1.5 -m-1 rounded text-text-muted hover:text-text-primary hover:bg-surface-3 active:bg-surface-3 transition-colors"
          >
            <ExternalLink size={14} aria-hidden="true" />
          </a>
        </div>
      ))}
    </div>
  );
}
