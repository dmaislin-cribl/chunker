// 1.3.151: an address the app doesn't know. It used to show the Runs page without a word, so a mistyped or
// old link looked like the right page. Capra's full-page empty state (components/Empty) with the way back.
import { Breadcrumb, Breadcrumbs, Button, PageHeader } from '@capra/core';
import { useLocation, useNavigate } from 'react-router-dom';
import { PageCrumbs } from '../components/ChunkMascot';
import Empty from '../components/Empty';

export default function NotFoundPage() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  return (
    <>
      <PageHeader breadcrumbs={<PageCrumbs><Breadcrumbs><Breadcrumb>Page not found</Breadcrumb></Breadcrumbs></PageCrumbs>} />
      <div className="content">
        <div className="span-12" data-not-found>
          <Empty size="lg" illustration="MissingSock" title="This page doesn't exist"
            description={`Chunker has no page at ${pathname}. The link may be old or mistyped.`}>
            <div className="row-tight">
              <Button variant="primary" onClick={() => navigate('/')}>Go to Runs</Button>
              <Button variant="secondary" onClick={() => navigate('/docs')}>Open Help</Button>
            </div>
          </Empty>
        </div>
      </div>
    </>
  );
}
