import { googleTagManagerSnippet } from '@roottale/cms-client/server';
import type { ReactNode } from 'react';
import { siteOrigin } from '../../data/site';
import { loadSiteIntegrations } from './site-verification';

const productionOrigin = new URL(siteOrigin).origin;

export function productionTrackingScript(script: string): string {
  return `(function(){var l=window.location;if(l.origin!==${JSON.stringify(productionOrigin)}||window.top!==window||l.pathname.toLowerCase().split('/')[1]==='preview')return;\n${script}\n})();`;
}

/**
 * layout은 자식의 404를 판정할 수 없으므로, notFound·주소 이동을 해결한
 * 공개 페이지에만 연결한다. /preview에는 연결하지 않는다.
 */
export function withSiteTracking<Props>(renderPage: (props: Props) => Promise<ReactNode>) {
  return async function TrackedPage(props: Props) {
    const content = await renderPage(props);
    const enabled = process.env.VERCEL_ENV === 'production';
    const integrations = enabled ? await loadSiteIntegrations() : undefined;
    const gtm = googleTagManagerSnippet(integrations?.googleTagManagerId);
    return <>
      {gtm ? (
        <script id="google-tag-manager" dangerouslySetInnerHTML={{ __html: productionTrackingScript(gtm.script) }} />
      ) : null}
      {content}
    </>;
  };
}
