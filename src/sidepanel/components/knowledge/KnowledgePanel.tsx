import { useEffect } from "react";
import { CrawlForm } from './CrawlForm';
import { KnowledgeList } from './KnowledgeList';
import { KnowledgeExportImport } from './KnowledgeExportImport';
import { KnowledgeSearch } from './KnowledgeSearch';
import { NextStepBanner } from '../shared/NextStepBanner';
import { useKnowledgeStore } from '../../stores/knowledge-store';
import { useNavigationStore } from '../../stores/navigation-store';

export function KnowledgePanel() {
  const store = useKnowledgeStore();
  const goTo = useNavigationStore((s) => s.setActiveTab);

  useEffect(() => {
    store.loadDocuments();
  }, []);

  return (
    <div className="flex flex-col gap-4 p-3">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-sm font-medium text-text-primary">Knowledge base</h2>
          <p className="text-2xs text-text-muted mt-0.5">
            Optional: crawl help docs to ground tests.{' '}
            {store.documents.length === 0 && !store.isCrawling && (
              <button onClick={() => goTo('explore')} className="text-primary-text hover:underline">
                Skip to Explore
              </button>
            )}
          </p>
        </div>
        {store.documents.length > 0 && (
          <dl className="flex-shrink-0 text-right text-2xs text-text-muted leading-snug">
            <div><dd className="inline font-mono text-text-primary">{store.documents.length}</dd> <dt className="inline">docs</dt></div>
            <div><dd className="inline font-mono text-text-primary">{store.vectorCount}</dd> <dt className="inline">vectors</dt></div>
          </dl>
        )}
      </div>

      <CrawlForm />

      {store.justCompleted && (
        <NextStepBanner
          title={`Knowledge indexed: ${store.justCompleted.docCount} docs, ${store.justCompleted.vectorCount} vectors`}
          detail="Next, map your app so flows and tests are grounded in real pages."
          ctaLabel="Explore"
          onContinue={() => { store.dismissCompletion(); goTo('explore'); }}
          onDismiss={store.dismissCompletion}
        />
      )}

      {store.documents.length > 0 && (
        <div className="border-t border-border pt-3">
          <h3 className="text-2xs font-medium text-text-muted mb-2">
            Query the index
          </h3>
          <KnowledgeSearch />
        </div>
      )}

      <div className="border-t border-border pt-3">
        <KnowledgeExportImport />
      </div>

      {store.documents.length > 0 && (
        <div>
          <h3 className="text-2xs font-medium text-text-muted mb-2">
            Indexed documents
          </h3>
          <KnowledgeList documents={store.documents} />
        </div>
      )}
    </div>
  );
}
